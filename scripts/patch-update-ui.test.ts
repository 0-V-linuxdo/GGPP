import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CHANGELOG_CATEGORIES,
  classifyChangelogNote,
  decomposeChangelogItem,
  flattenChangelogToastItems,
  getUpdateUiStrings,
  groupChangelogNotes,
  isEligibleUpdateToastLocation,
  markUpdateToastShownWithEnv,
  parseChangelogMarkdown,
  parseInlineMarkdown,
  patchNotifyJs,
  patchRootJs,
  patchSettingsIndex,
  patchStylesCss,
  patchToastJs,
  patchUpdatesTab,
  renderInlineMdWithH,
  resolvePendingUpdateWithEnv,
  sanitizeChangelogNoteForLocale,
  splitChangelogDetailPoints,
  structureChangelogNotes,
  UPDATE_BASE_KEY,
  UPDATE_SHOWN_KEY,
  UPDATE_STATE_GM_KEY,
} from "./patch-update-ui.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("parseInlineMarkdown", () => {
  test("parses bold and inline code without leaking raw markers", () => {
    const tokens = parseInlineMarkdown(
      "Fix **MessageStars** hiding the Star button (`actionBarIsDetachedFromMessage` now checks bottom).",
    );
    expect(tokens).toEqual([
      { type: "text", value: "Fix " },
      { type: "bold", value: "MessageStars" },
      { type: "text", value: " hiding the Star button (" },
      { type: "code", value: "actionBarIsDetachedFromMessage" },
      { type: "text", value: " now checks bottom)." },
    ]);
  });

  test("preserves plain text and unmatched symbols safely", () => {
    expect(parseInlineMarkdown("Updated from v0.2.56.")).toEqual([{ type: "text", value: "Updated from v0.2.56." }]);
    expect(parseInlineMarkdown("")).toEqual([]);
    expect(parseInlineMarkdown("a * b `unclosed")).toEqual([{ type: "text", value: "a * b `unclosed" }]);
  });

  test("parses nested inline code, double-backticks, and escaped backticks without leaking raw markers", () => {
    const tokens = parseInlineMarkdown(
      "- **Fix `BetterQueue` Premature Loop Auto-Send (`waitMode`: `\"full\"` vs `\"turn\"`)**: Parse `` `code` `` and `Ctrl + \\`` cleanly.",
    );
    expect(tokens).toEqual([
      { type: "text", value: "- " },
      { type: "bold", value: "Fix " },
      { type: "bold_code", value: "BetterQueue" },
      { type: "bold", value: " Premature Loop Auto-Send (" },
      { type: "bold_code", value: "waitMode" },
      { type: "bold", value: ": " },
      { type: "bold_code", value: "\"full\"" },
      { type: "bold", value: " vs " },
      { type: "bold_code", value: "\"turn\"" },
      { type: "bold", value: ")" },
      { type: "text", value: ": Parse " },
      { type: "code", value: "`code`" },
      { type: "text", value: " and " },
      { type: "code", value: "Ctrl + `" },
      { type: "text", value: " cleanly." },
    ]);

    // Also verify actual VNode output from the exact bundled renderInlineMd function
    const fakeH = (tag: string, props: Record<string, unknown>, children: unknown) => ({ tag, props, children });
    const vnodes = renderInlineMdWithH(
      "**Fix `BetterQueue` Mode (`\"full\"` / `\"turn\"`)**: Clean toast.",
      fakeH,
    ) as Array<any>;
    expect(Array.isArray(vnodes)).toBe(true);
    expect(vnodes[0]?.tag).toBe("strong");
    const boldKids = vnodes[0]?.children as Array<any>;
    expect(boldKids[0]).toBe("Fix ");
    expect(boldKids[1]?.tag).toBe("code");
    expect(boldKids[1]?.children).toBe("BetterQueue");
    expect(boldKids[2]).toBe(" Mode (");
    expect(boldKids[3]?.tag).toBe("code");
    expect(boldKids[3]?.children).toBe("\"full\"");
    expect(boldKids[4]).toBe(" / ");
    expect(boldKids[5]?.tag).toBe("code");
    expect(boldKids[5]?.children).toBe("\"turn\"");
    expect(boldKids[6]).toBe(")");
    expect(vnodes[1]).toBe(": Clean toast.");
  });

  test("strips bilingual Chinese glosses across ALL historical CHANGELOG lines on non-Chinese locales while preserving zh locales", () => {
    const mixed =
      "**Selectable Queue Send-Timing Mode (`waitMode`: `\"full\"` = `等完全结束` [Default] vs `\"turn\"` = `等本次回复结束`)**: Synced `Send timing / 发送时机` setting (`等完全结束` / `等本次回复结束`).";
    const enCleaned = sanitizeChangelogNoteForLocale(mixed, "en-US");
    expect(enCleaned).not.toMatch(/[\u3400-\u9fff\uf900-\ufaff]/);
    expect(enCleaned).toContain("`\"full\"` [Default] vs `\"turn\"`");
    expect(enCleaned).toContain("`Send timing`");
    expect(sanitizeChangelogNoteForLocale(mixed, "zh-CN")).toBe(mixed);

    // Edge cases flagged by i18n audit:
    // 1) Stacked backtick + quote & language labels (`0.2.250`)
    const s250 = sanitizeChangelogNoteForLocale(
      'align English label `"Share"` / Simplified Chinese `"分享"` / Traditional Chinese `"共用"` and notebook glyph',
      "en-US",
    );
    expect(s250).toBe('align English label `"Share"` and notebook glyph');

    // 2) HTML attribute `aria-label="移除/Remove ..."` (`0.2.243`) must NOT corrupt `aria-label="`
    const s243 = sanitizeChangelogNoteForLocale(
      'falling back to `<button aria-label="移除/Remove ...">close</button>` plus reset',
      "en-US",
    );
    expect(s243).toBe('falling back to `<button aria-label="Remove ...">close</button>` plus reset');

    // 3) Nested `(N)` inside backtick toggle glosses (`0.2.239`)
    const s239 = sanitizeChangelogNoteForLocale(
      "inline footer toggle (`Show Google (N)` ↔ `Hide Google` / `显示推荐 (N)` ↔ `隐藏推荐`) synced",
      "en-US",
    );
    expect(s239).toBe("inline footer toggle (`Show Google (N)` ↔ `Hide Google`) synced");

    // 4) Inline LaTeX `$O(\text{depth})$` (`0.2.251`)
    expect(sanitizeChangelogNoteForLocale("and $O(\\text{depth})$ bottom-up walk", "en-US")).toBe(
      "and O(depth) bottom-up walk",
    );

    // 5) Exhaustive check across ALL lines of sites/gemini/CHANGELOG.md
    const changelog = readFileSync(resolve(ROOT, "sites/gemini/CHANGELOG.md"), "utf8");
    const sections = changelog.split(/^##\s+/m).slice(1, 3);
    expect(sections.length).toBeGreaterThanOrEqual(2);
    for (const sec of sections) {
      expect(sec).not.toMatch(/[\u3400-\u9fff\uf900-\ufaff]/);
    }
    for (const line of changelog.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const cleaned = sanitizeChangelogNoteForLocale(line, "en-US");
      expect(cleaned).not.toMatch(/[\u3400-\u9fff\uf900-\ufaff]/);
    }
  });
});

describe("getUpdateUiStrings", () => {
  test("returns Simplified Chinese strings for zh-CN locales and Traditional Chinese strings for zh-TW / zh-HK", () => {
    const t = getUpdateUiStrings("zh-CN");
    expect(t.updatedTitle("GG++")).toBe("GG++ 已更新");
    expect(t.idleHint).toBe("悬停可暂停");
    expect(t.pausedHint).toBe("已暂停自动关闭");
    expect(t.viewDetails).toBe("查看详情 →");
    expect(t.moreChanges(2)).toBe("另有 2 项更新");
    expect(t.categories).toEqual({
      new: "新增",
      improved: "优化",
      perf: "性能",
      fixed: "修复",
      removed: "移除",
    });
    expect(t.allFilter).toBe("全部");
    expect(t.whatsNewTitle).toBe("更新日志");

    const tw = getUpdateUiStrings("zh-TW");
    expect(tw.updatedTitle("GG++")).toBe("GG++ 已更新");
    expect(tw.idleHint).toBe("懸停可暫停");
    expect(tw.pausedHint).toBe("已暫停自動關閉");
    expect(tw.viewDetails).toBe("查看詳情 →");
    expect(tw.moreChanges(2)).toBe("另有 2 項更新");
    expect(tw.categories.improved).toBe("改進");
    expect(tw.categories.fixed).toBe("修復");
    expect(tw.categories.perf).toBe("效能");
    expect(tw.whatsNewTitle).toBe("更新日誌");
  });

  test("returns English strings for en and non-zh locales", () => {
    const t = getUpdateUiStrings("en-US");
    expect(t.updatedTitle("GG++")).toBe("GG++ updated");
    expect(t.idleHint).toBe("Hover to pause");
    expect(t.pausedHint).toBe("Auto-close paused");
    expect(t.viewDetails).toBe("View details →");
    expect(t.moreChanges(1)).toBe("+1 more change");
    expect(t.moreChanges(3)).toBe("+3 more changes");
  });
});

describe("update notification & changelog UI patch", () => {
  test("built production userscript contains v2 update toast, hover-pause, i18n, and clone-pill styles", () => {
    const js = readFileSync(resolve(ROOT, "userscript/GGPP.user.js"), "utf8");
    expect(js).not.toContain("— click for details.");
    expect(js).toContain("View details →");
    expect(js).toContain("已暂停自动关闭");
    expect(js).toContain("Auto-close paused");
    expect(js).toContain("uspp-ggpp-notify-head");
    expect(js).toContain("uspp-ggpp-notify-close");
    expect(js).toContain("uspp-ggpp-notify-progress");
    expect(js).toContain("uspp-ggpp-update-head");
    expect(js).toContain("uspp-ggpp-update-brand");
    expect(js).not.toContain("uspp-ggpp-update-dot");
    expect(js).toContain("uspp-ggpp-update-ver");
    expect(js).toContain("uspp-ggpp-update-list");
    expect(js).toContain("uspp-ggpp-update-item-title");
    expect(js).toContain("uspp-ggpp-update-cta");
    expect(js).toContain("uspp-ggpp-inline-code-nowrap");
    expect(js).toContain("box-decoration-break: clone");
    expect(js).toContain("--ggpp-tooltip-bg");
    expect(js).toContain("--gem-sys-color--inverse-surface");
    expect(js).toContain('preferredPlacement: "above"');
    expect(js).toContain("ggpp:updateToastShown");
    expect(js).toContain("ggpp:updateToastFrom");
    expect(js).toContain("afterStartRan");
    expect(js).toContain("ensureRoot({ interactive: true })");
    expect(js).toContain("runForegroundUpdateToast");
    expect(js).toContain(
      "uspp-ggpp-root { position: fixed; inset: 0; z-index: 2147483500; pointer-events: none; color-scheme: var(--uspp-ggpp-color-scheme, light dark); }",
    );
    expect(js).toContain(".uspp-ggpp-modal-body::-webkit-scrollbar-thumb");
    expect(js).toContain("--ggpp-notify-stack-offset");
    expect(js).toContain("--uspp-ggpp-fg-warning:");
    expect(js).not.toContain("--uspp-ggpp-fg-success:");
    expect(js).toContain("--uspp-ggpp-notify-accent: var(--uspp-ggpp-fg-danger)");
    expect(js).toContain("background: var(--uspp-ggpp-notify-accent)");
  });

  test("patchStylesCss keeps original blue accent on SUCCESS/update/INFO toasts while coloring ERROR and WARNING progress bars", () => {
    const rawCss = [
      ":root{--uspp-button-ghost-hover:rgb(0 0 0 / .06);}",
      ".dark{--uspp-button-ghost-hover:rgb(255 255 255 / .08);}",
      "uspp-root { position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; }",
      ".uspp-notify-stack { position: fixed; right: 16px; bottom: 16px; z-index: 2147483600; display: flex; flex-direction: column; gap: 8px; width: min(360px, calc(100vw - 32px)); pointer-events: none; }",
      ".uspp-notify { display: flex; align-items: flex-start; gap: 10px; padding: 10px 8px 10px 14px; border-radius: 14px; background: var(--uspp-surface-l2); color: var(--uspp-fg-primary); border: 1px solid var(--uspp-border-l2); box-shadow: 0 8px 32px rgb(0 0 0 / .3); font-size: 14px; pointer-events: auto; animation: uspp-fade .12s ease-out; }",
      ".uspp-notify[data-clickable] { cursor: pointer; }",
      '.uspp-notify[data-type="ERROR"] { border-color: var(--uspp-fg-danger); }',
      ".uspp-notify-text { flex: 1; min-width: 0; }",
      ".uspp-notify-title { font-weight: 600; }",
      ".uspp-notify-body { color: var(--uspp-fg-secondary); font-size: 13px; margin-top: 2px; word-break: break-word; }",
      ".uspp-changelog-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }",
    ].join("\n");
    const out = patchStylesCss(rawCss);
    expect(out).toContain("--uspp-color-scheme:light;--uspp-accent:#1a73e8;--uspp-fg-warning:#e37400;");
    expect(out).toContain("--uspp-color-scheme:dark;--uspp-accent:#8ab4f8;--uspp-fg-warning:#fdd663;");
    expect(out).toContain(".uspp-notify { --uspp-notify-accent: var(--uspp-accent);");
    expect(out).toContain('.uspp-notify[data-type="ERROR"] { --uspp-notify-accent: var(--uspp-fg-danger); border-color: var(--uspp-fg-danger); }');
    expect(out).toContain('.uspp-notify[data-type="ERROR"][data-clickable]:hover { border-color: var(--uspp-fg-danger); }');
    expect(out).toContain('.uspp-notify[data-type="WARNING"], .uspp-notify[data-type="WARN"] { --uspp-notify-accent: var(--uspp-fg-warning);');
    expect(out).not.toContain('.uspp-notify[data-type="SUCCESS"]');
    expect(out).not.toContain("--uspp-fg-success");
    expect(out).toContain(".uspp-notify-progress { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: var(--uspp-notify-accent); opacity: .7;");
    expect(out).toContain("--uspp-cat-new-fg:#15803d;");
    expect(out).toContain("--uspp-cat-new-fg:#4ade80;");
    expect(out).toContain('.uspp-changelog-badge[data-cat="fixed"]');
    expect(out).toContain(".uspp-changelog-filters");
    expect(out).toContain(".uspp-changelog-item + .uspp-changelog-item { border-top: 1px solid var(--uspp-divider-soft); }");
    expect(out).toContain(".uspp-update-cta { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 10px; border-top: 1px solid var(--uspp-divider);");
    expect(out).toContain(".uspp-modal-body::-webkit-scrollbar-thumb");
    expect(out).not.toContain(".uspp-update-dot");
  });

  test("parseChangelogMarkdown, classifyChangelogNote, groupChangelogNotes, and flattenChangelogToastItems categorize Keep-a-Changelog sections, historical bullets, and nested sub-items cleanly", () => {
    expect(CHANGELOG_CATEGORIES).toEqual(["new", "improved", "perf", "fixed", "removed"]);

    const sampleMd = [
      "## 0.2.331 - 2027-01-01",
      "",
      "### Added",
      "- **Categorized Changelog UI (`Updates`)**: Group entries by semantic category.",
      "",
      "### Improved",
      "- **Toast Category Pills (`Update UI`)**: Show semantic pills on toast bullets.",
      "",
      "### Fixed",
      "- **Umbrella Bug Fix (`Core`)**:",
      "  - **Sub-fix One**: Resolve storage race.",
      "  - **Sub-fix Two**: Clamp rollback watermarks.",
      "",
      "## 0.2.323",
      "",
      "- **Eliminate Blink `:has()` Subtree Style-Invalidation Cascade (`ThinkingPanel`)**:",
      "  - **Replace Broad `:has()` Selectors**: Cut recalc latency by 10x.",
    ].join("\n");

    const entries = parseChangelogMarkdown(sampleMd);
    expect(entries.length).toBe(2);
    expect(entries[0]?.version).toBe("0.2.331");
    expect(entries[0]?.date).toBe("2027-01-01");

    const groups331 = groupChangelogNotes(entries[0]!.notes);
    expect(groups331.map((g: any) => g.category)).toEqual(["new", "improved", "fixed"]);
    const fixedGroup = groups331.find((g: any) => g.category === "fixed");
    expect(fixedGroup?.items.length).toBe(1);
    // Dangling trailing colon stripped on umbrella item, with 2 nested children preserved!
    expect(fixedGroup?.items[0]?.text).toBe("**Umbrella Bug Fix (`Core`)**");
    expect(fixedGroup?.items[0]?.children.length).toBe(2);

    // Toast flattener expands bodyless umbrella items into concrete actionable bullets without dangling colons:
    const toastItems = flattenChangelogToastItems([entries[0]!]);
    expect(toastItems.length).toBe(4);
    expect(toastItems.map((i: any) => i.category)).toEqual(["new", "improved", "fixed", "fixed"]);
    for (const item of toastItems) {
      expect(item.text.endsWith(":")).toBe(false);
    }

    // Historical un-sectioned performance entry auto-classifies as "perf" with nested child preserved:
    const groups323 = groupChangelogNotes(entries[1]!.notes);
    expect(groups323.map((g: any) => g.category)).toEqual(["perf"]);
    expect(groups323[0]?.items[0]?.text.endsWith(":")).toBe(false);
    expect(groups323[0]?.items[0]?.children.length).toBe(1);

    // Verify all 30 real bundled entries in sites/gemini/CHANGELOG.md parse into >=1 valid category with zero dangling colons:
    const realChangelog = parseChangelogMarkdown(readFileSync(resolve(ROOT, "sites/gemini/CHANGELOG.md"), "utf8"), 30);
    expect(realChangelog.length).toBe(30);
    for (const entry of realChangelog) {
      const structured = structureChangelogNotes(entry.notes);
      expect(structured.length).toBeGreaterThan(0);
      for (const item of structured) {
        expect(CHANGELOG_CATEGORIES).toContain(item.category);
        expect(item.text.trim().endsWith(":")).toBe(false);
      }
    }

    // Verify patchUpdatesTab upgrades upstream UpdatesTab.js cleanly:
    const upstreamPath = resolve(
      process.env.USPP_DIR || resolve(ROOT, ".build-deps/UserscriptPP"),
      "core/settings/UpdatesTab.js",
    );
    const rawUpdatesTab = existsSync(upstreamPath)
      ? readFileSync(upstreamPath, "utf8")
      : [
          'import { h, useSubscription } from "../ui/react.js";',
          'const when = t => (t ? new Date(t).toLocaleString() : "never");',
          "export function ChangelogList({ entries = CHANGELOG, current = VERSION }) {",
          '    if (!entries.length) return h("div", { className: "uspp-empty" }, "No changelog in this build.");',
          '    return h("div", { className: "uspp-changelog" }, entries.map(e => h("div", { key: e.version, className: "uspp-section", "data-uspp-changelog-version": e.version },',
          '        h("div", { className: "uspp-row-title" }, `v${e.version}`, e.date && h("span", { className: "uspp-muted uspp-small" }, ` · ${e.date}`),',
          '            compareVersions(e.version, current) === 0 && h("span", { className: "uspp-muted uspp-small" }, " · installed")),',
          '        e.notes.length > 0 && h("ul", { className: "uspp-changelog-notes" }, e.notes.map((n, i) => h("li", { key: i }, n))))));',
          "}",
          "",
          "/** 更新日志弹窗:entries 缺省为全部 */",
          'export function openChangelog({ entries = CHANGELOG, title = "What\'s new" } = {}) {',
          '    const key = "uspp-changelog";',
          "    openModal(() => h(ModalCard, { title, subtitle: `Installed: v${VERSION}`, width: 560, onClose: () => closeModal(key) }, h(ChangelogList, { entries })), { modalKey: key });",
          "    return key;",
          "}",
        ].join("\n");
    const patchedUpdatesTab = patchUpdatesTab(rawUpdatesTab);
    expect(patchedUpdatesTab).toContain("useState");
    expect(patchedUpdatesTab).toContain("uspp-changelog-filters");
    expect(patchedUpdatesTab).toContain("uspp-changelog-badge");
    expect(patchedUpdatesTab).toContain("uspp-changelog-subitems");
    expect(patchedUpdatesTab).toContain('className: "uspp-changelog-entry", "data-uspp-changelog-version"');
    expect(patchedUpdatesTab).not.toContain('className: "uspp-section", "data-uspp-changelog-version"');

    const decomposed = decomposeChangelogItem(
      "**Structured Release Notes (`Updates`, `Update UI`)**: Clean single-level dividers.",
    );
    expect(decomposed).toEqual({
      title: "Structured Release Notes",
      scopes: ["Updates", "Update UI"],
      body: "Clean single-level dividers.",
    });
  });

  test("patched afterStart defers update toast in hidden tabs and commits ggpp:updateToastShown only on DOM mount", () => {
    const notifySrc = `export function notify(opts = {}) {
    const n = { id: ++seq, at: Date.now(), type: String(opts.type || "INFO").toUpperCase(), title: opts.title ?? SCRIPT_NAME, body: opts.body ?? "", icon: opts.icon, onClick: opts.onClick, plugin: opts.plugin };
    history.unshift(n);
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
    shown = [n, ...shown].slice(0, MAX_SHOWN);
    ensureRoot();
    emit();
    const close = () => { if (!shown.includes(n)) return; shown = shown.filter(x => x !== n); emit(); };
    const duration = opts.duration ?? 5000;
    if (duration > 0) setTimeout(close, duration);
    if (opts.system) sendSystem(n);
    return close;
}
function NotifyHost() {
    useSubscription(subscribeNotifications);
    if (!shown.length) return null;
    return h("div", { className: "uspp-notify-stack" }, shown.map(n => h("div", {
        key: n.id, className: "uspp-notify", "data-type": n.type, role: "status", "data-clickable": n.onClick ? "" : undefined,
        onClick: () => { if (!n.onClick) return; try { n.onClick(); } catch (e) { logger.error("通知点击处理出错", e); } shown = shown.filter(x => x !== n); emit(); },
    },
    n.icon && h("div", { className: "uspp-notify-icon" }, typeof n.icon === "function" ? h(n.icon, { size: 5 }) : n.icon),
    h("div", { className: "uspp-notify-text" },
        h("div", { className: "uspp-notify-title" }, n.title),
        n.body && h("div", { className: "uspp-notify-body" }, n.body)),
    h("button", { type: "button", className: "uspp-btn uspp-btn-icon", "aria-label": "Close", onClick: e => { e.stopPropagation(); shown = shown.filter(x => x !== n); emit(); } }, h(CloseIcon, { size: 4 })))));
}`;
    const patchedNotify = patchNotifyJs(notifySrc);
    expect(patchedNotify).toContain("ensureRoot({ interactive: true })");
    expect(patchedNotify).toContain("ref: n.markDomMounted");

    const settingsSrc = `import { SCRIPT_NAME, SUPPORT_URL, W, GM } from "../env.js";
import { SettingsStore } from "../lib/settings.js";
import { notify } from "../ui/notify.js";
import { canUpdate, checkForUpdate, installUpdate, noteRunningVersion, maybeAutoCheck } from "../lib/updater.js";
function afterStart() {
    const changed = noteRunningVersion();
    if (changed) notify({
        title: \`\${SCRIPT_NAME} updated to v\${changed.to}\`,
        body: changed.entries.length ? \`\${changed.entries.flatMap(e => e.notes).slice(0, 2).join(" · ")}\${changed.entries.flatMap(e => e.notes).length > 2 ? " …" : ""} — click for details.\` : \`Updated from v\${changed.from}.\`,
        type: "success", duration: 12000,
        onClick: changed.entries.length ? () => openChangelog({ entries: changed.entries, title: \`What's new since v\${changed.from}\` }) : undefined,
    });
    maybeAutoCheck(announceUpdate).catch(() => { });
}`;
    const patchedSettings = patchSettingsIndex(settingsSrc);
    expect(patchedSettings).toContain("VERSION");
    expect(patchedSettings).toContain("Settings, SettingsStore, PlainSettings");
    expect(patchedSettings).toContain("CHANGELOG, compareVersions");
    expect(patchedSettings).toContain('document.visibilityState === "hidden"');
    expect(patchedSettings).toContain("onMounted: () => markUpdateToastShown(changed.to)");
    expect(patchedNotify).toContain("scheduleMountCommit");
    expect(patchedNotify).toContain("n.commitMounted()");
  });

  test("resolvePendingUpdateWithEnv & markUpdateToastShownWithEnv prioritize GM settings over polluted localStorage, survive early redirects, and heal downgrades", () => {
    const compareVersions = (a: string, b: string) => {
      const na = String(a).replace(/^v/i, "").split(".").map(Number);
      const nb = String(b).replace(/^v/i, "").split(".").map(Number);
      for (let i = 0; i < Math.max(na.length, nb.length); i++) {
        const x = na[i] ?? 0;
        const y = nb[i] ?? 0;
        if (x !== y) return x > y ? 1 : -1;
      }
      return 0;
    };
    const changelog = [
      { version: "0.2.330", date: null, notes: ["Fix post-update changelog toast reliability."] },
      { version: "0.2.329", date: null, notes: ["Fix baseline New badges on plugin cards."] },
      { version: "0.2.328", date: null, notes: ["Restore accent-blue progress bar."] },
    ];
    const makeMemoryStorage = (initial: Record<string, string> = {}) => {
      const map = new Map(Object.entries(initial));
      return {
        getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
        setItem: (k: string, v: string) => {
          map.set(k, String(v));
        },
        removeItem: (k: string) => {
          map.delete(k);
        },
      };
    };
    const makeEnv = (version: string, plainSettings: any, storage: ReturnType<typeof makeMemoryStorage>) => ({
      version,
      plainSettings,
      settingsProxy: plainSettings,
      storage,
      changelog,
      compareVersions,
      noteRunningVersion() {
        plainSettings.plugins ??= {};
        const plain = (plainSettings.plugins.Settings ??= {});
        const prev = typeof plain.lastVersion === "string" ? plain.lastVersion : null;
        if (prev !== version) plain.lastVersion = version;
        if (!prev || compareVersions(version, prev) <= 0) return null;
        const entries = changelog.filter(
          (e) => compareVersions(e.version, prev) > 0 && compareVersions(e.version, version) <= 0,
        );
        return { from: prev, to: version, entries };
      },
    });

    // 1) Cross-world split-brain: page localStorage already has "0.2.330" (e.g. from MAIN-world script),
    // while Violentmonkey GM `lastVersion` is "0.2.329" -> MUST STILL pop v0.2.329 -> v0.2.330!
    const gmState1: any = { plugins: { Settings: { lastVersion: "0.2.329" } } };
    const ls1 = makeMemoryStorage({ [UPDATE_SHOWN_KEY]: "0.2.330" });
    const env1 = makeEnv("0.2.330", gmState1, ls1);
    const res1 = resolvePendingUpdateWithEnv(env1);
    expect(res1).not.toBeNull();
    expect(res1?.from).toBe("0.2.329");
    expect(res1?.to).toBe("0.2.330");
    expect(res1?.entries.map((e: any) => e.version)).toEqual(["0.2.330"]);
    expect(gmState1.plugins.Settings.lastVersion).toBe("0.2.330");
    expect(gmState1.plugins.Settings.updateToastFrom).toBe("0.2.329");
    expect(ls1.getItem(UPDATE_SHOWN_KEY)).toBe("0.2.329");

    // 2) Early SPA redirect / sub-600ms reload BEFORE markUpdateToastShown runs -> second load STILL pops!
    const res1Retry = resolvePendingUpdateWithEnv(makeEnv("0.2.330", gmState1, ls1));
    expect(res1Retry?.from).toBe("0.2.329");
    expect(res1Retry?.to).toBe("0.2.330");

    // Once visible for >= 600ms (or clicked/closed), markUpdateToastShown commits in both GM and localStorage:
    markUpdateToastShownWithEnv("0.2.330", env1);
    expect(gmState1.plugins.Settings.updateToastShown).toBe("0.2.330");
    expect(gmState1.plugins.Settings.updateToastFrom).toBeUndefined();
    expect(ls1.getItem(UPDATE_SHOWN_KEY)).toBe("0.2.330");
    expect(ls1.getItem(UPDATE_BASE_KEY)).toBeNull();

    // Subsequent reload on 0.2.330 does not duplicate the toast:
    expect(resolvePendingUpdateWithEnv(makeEnv("0.2.330", gmState1, ls1))).toBeNull();

    // 3) Rollback / downgrade (0.2.330 -> 0.2.328) clamps shown version down without popping a toast,
    // and upgrading back up (0.2.328 -> 0.2.330) pops v0.2.328 -> v0.2.330 cleanly!
    expect(resolvePendingUpdateWithEnv(makeEnv("0.2.328", gmState1, ls1))).toBeNull();
    expect(gmState1.plugins.Settings.lastVersion).toBe("0.2.328");
    expect(gmState1.plugins.Settings.updateToastShown).toBe("0.2.328");
    expect(ls1.getItem(UPDATE_SHOWN_KEY)).toBe("0.2.328");

    const afterRollbackUpgrade = resolvePendingUpdateWithEnv(makeEnv("0.2.330", gmState1, ls1));
    expect(afterRollbackUpgrade?.from).toBe("0.2.328");
    expect(afterRollbackUpgrade?.to).toBe("0.2.330");
    expect(afterRollbackUpgrade?.entries.map((e: any) => e.version)).toEqual(["0.2.330", "0.2.329"]);

    // 4) Brand-new fresh install does not pop an update toast and seeds baseline shown version:
    const freshGm: any = { plugins: {} };
    const freshLs = makeMemoryStorage();
    expect(resolvePendingUpdateWithEnv(makeEnv("0.2.330", freshGm, freshLs))).toBeNull();
    expect(freshGm.plugins.Settings.lastVersion).toBe("0.2.330");
    expect(freshGm.plugins.Settings.updateToastShown).toBe("0.2.330");
    expect(freshLs.getItem(UPDATE_SHOWN_KEY)).toBe("0.2.330");
  });

  test("patchers fail fast if upstream anchors disappear", () => {
    expect(() => patchRootJs("no anchor")).toThrow();
    expect(() => patchNotifyJs("no anchor")).toThrow();
    expect(() => patchToastJs("no anchor")).toThrow();
    expect(() => patchSettingsIndex("no anchor")).toThrow();
    expect(() => patchUpdatesTab("no anchor")).toThrow();
    expect(() => patchStylesCss("no anchor")).toThrow();
  });

  test("v0.2.340: dedicated GM update state survives stale-tab Settings flushSync clobbers, blocks non-app routes/iframes, and requires visual render + window focus before committing", () => {
    const compareVersions = (a: string, b: string) => {
      const na = String(a).replace(/^v/i, "").split(".").map(Number);
      const nb = String(b).replace(/^v/i, "").split(".").map(Number);
      for (let i = 0; i < Math.max(na.length, nb.length); i++) {
        const x = na[i] ?? 0;
        const y = nb[i] ?? 0;
        if (x !== y) return x > y ? 1 : -1;
      }
      return 0;
    };
    const changelog = [
      { version: "0.2.340", date: null, notes: ["### Fixed", "- Harden post-update changelog toast delivery."] },
      { version: "0.2.339", date: null, notes: ["### Fixed", "- Durable browser-restart queue persistence."] },
    ];

    // 1) Route & top-frame eligibility: `/robots.txt`, `/_/bscframe`, static files, and iframes never consume toast
    expect(isEligibleUpdateToastLocation({ pathname: "/app" }, true)).toBe(true);
    expect(isEligibleUpdateToastLocation({ pathname: "/app/19ccd96177ff5a78" }, true)).toBe(true);
    expect(isEligibleUpdateToastLocation({ pathname: "/u/1/app/0f371bf16d2d0898" }, true)).toBe(true);
    expect(isEligibleUpdateToastLocation({ pathname: "/gems/view" }, true)).toBe(true);
    expect(isEligibleUpdateToastLocation({ pathname: "/robots.txt" }, true)).toBe(false);
    expect(isEligibleUpdateToastLocation({ pathname: "/_/bscframe" }, true)).toBe(false);
    expect(isEligibleUpdateToastLocation({ pathname: "/manifest.json" }, true)).toBe(false);
    expect(isEligibleUpdateToastLocation({ pathname: "/app" }, false)).toBe(false);

    // 2) Dedicated GM key (`ggpp:updateState:v2`) survives stale-tab `PlainSettings.plugins.Settings` clobber
    const gmKv = new Map<string, unknown>();
    const lsMap = new Map<string, string>([[UPDATE_SHOWN_KEY, "0.2.340"]]);
    const storage = {
      getItem: (k: string) => (lsMap.has(k) ? lsMap.get(k)! : null),
      setItem: (k: string, v: string) => { lsMap.set(k, String(v)); },
      removeItem: (k: string) => { lsMap.delete(k); },
    };
    const plainSettings: any = { plugins: { Settings: { lastVersion: "0.2.339", updateToastShown: "0.2.339" } } };
    const makeEnv = (version: string, bootAt = 1000, now = 1000) => ({
      version,
      plainSettings,
      settingsProxy: plainSettings,
      storage,
      gmGet: (k: string) => gmKv.get(k) ?? null,
      gmSet: (k: string, v: unknown) => { gmKv.set(k, v); },
      bootAt,
      now,
      changelog,
      compareVersions,
      noteRunningVersion() {
        plainSettings.plugins ??= {};
        const plain = (plainSettings.plugins.Settings ??= {});
        const prev = typeof plain.lastVersion === "string" ? plain.lastVersion : null;
        if (prev !== version) plain.lastVersion = version;
        if (!prev || compareVersions(version, prev) <= 0) return null;
        return {
          from: prev,
          to: version,
          entries: changelog.filter(
            (e) => compareVersions(e.version, prev) > 0 && compareVersions(e.version, version) <= 0,
          ),
        };
      },
    });

    // Tab 1 boots 0.2.340 -> detects 0.2.339 -> 0.2.340, writes dedicated GM pendingFrom = "0.2.339", closes before 600ms
    const firstBoot = resolvePendingUpdateWithEnv(makeEnv("0.2.340", 1000, 1000));
    expect(firstBoot?.from).toBe("0.2.339");
    expect(firstBoot?.to).toBe("0.2.340");
    expect((gmKv.get(UPDATE_STATE_GM_KEY) as any)?.pendingFrom).toBe("0.2.339");

    // Simulate stale un-reloaded v0.2.339 tab closing and clobbering `PlainSettings.plugins.Settings` (wiping `updateToastFrom`)
    // AND polluting `localStorage[UPDATE_SHOWN_KEY] = "0.2.340"`:
    plainSettings.plugins.Settings = { lastVersion: "0.2.340" };
    lsMap.set(UPDATE_SHOWN_KEY, "0.2.340");
    lsMap.delete(UPDATE_BASE_KEY);

    // Tab 2 boots 0.2.340 -> STILL pops v0.2.339 -> v0.2.340 thanks to dedicated GM key!
    const secondBoot = resolvePendingUpdateWithEnv(makeEnv("0.2.340", 2000, 2000));
    expect(secondBoot?.from).toBe("0.2.339");
    expect(secondBoot?.to).toBe("0.2.340");

    // Stale old tab (`0.2.339`) booted at t=500 waking up at t=2500 AFTER 0.2.340 already wrote updatedAt=2000 -> no-op, zero clobber!
    expect(resolvePendingUpdateWithEnv(makeEnv("0.2.339", 500, 2500))).toBeNull();
    expect((gmKv.get(UPDATE_STATE_GM_KEY) as any)?.lastSeenVersion).toBe("0.2.340");
    expect((gmKv.get(UPDATE_STATE_GM_KEY) as any)?.pendingFrom).toBe("0.2.339");

    // Commit after visual render + window focus -> marks shown across dedicated GM, Settings, and localStorage
    markUpdateToastShownWithEnv("0.2.340", makeEnv("0.2.340", 2000, 2600));
    expect((gmKv.get(UPDATE_STATE_GM_KEY) as any)?.shownVersion).toBe("0.2.340");
    expect((gmKv.get(UPDATE_STATE_GM_KEY) as any)?.pendingFrom).toBeNull();
    expect(resolvePendingUpdateWithEnv(makeEnv("0.2.340", 3000, 3000))).toBeNull();

    // 3) patchRootJs preserves interactive across 300ms retry and re-attaches shadow styles on host re-append
    const rawRoot = [
      "let root = null, host = null, shadow = null, retry = 0;",
      "export function ensureRoot({ interactive = false } = {}) {",
      "    if (interactive) wantUi();",
      "    if (root) {",
      "        if (host && !host.isConnected && document.body) document.body.appendChild(host);",
      "        return true;",
      "    }",
      "    const R = getRenderer();",
      "    if (!R || !document.body) {",
      "        // 渲染器或 <body> 还没好:稍后自动再试,已登记的弹窗届时显示",
      "        if (!retry) retry = setTimeout(() => { retry = 0; ensureRoot(); }, 300);",
      "        return false;",
      "    }",
      "    return true;",
      "}",
    ].join("\n");
    const patchedRoot = patchRootJs(rawRoot);
    expect(patchedRoot).toContain("if (shadow) attachShadowStyles(shadow);");
    expect(patchedRoot).toContain("ensureRoot({ interactive: nextInteractive })");
  });

  test("v0.2.341: collapses changelog item details by default, splits multi-clause prose into concise atomic points, and styles high-contrast scope chips", () => {
    const denseProse =
      'Store the seen-version watermark in a dedicated monotonic GM storage key (`ggpp:updateState:v2`) isolated from routine debounced `ctx.settings` saves; guard against stale tabs booting after a new version has already been seen, skip update-toast evaluation on non-chat paths (`/robots.txt`, `/_/...`, static assets, and iframes), remove `uspp-ggpp-root` from `IMMERSIVE_CHROME_SELECTOR`, and verify real rendered box geometry plus window focus before committing.';
    const pts = splitChangelogDetailPoints(denseProse);
    expect(pts.length).toBe(5);
    expect(pts[0]).toStartWith("Store the seen-version watermark");
    expect(pts[1]).toStartWith("Guard against stale tabs");
    expect(pts[2]).toContain("(`/robots.txt`, `/_/...`, static assets, and iframes)");
    expect(pts[3]).toStartWith("Remove `uspp-ggpp-root`");
    expect(pts[4]).toStartWith("Verify real rendered box geometry");

    const upstreamPath = resolve(
      process.env.USPP_DIR || resolve(ROOT, ".build-deps/UserscriptPP"),
      "core/settings/UpdatesTab.js",
    );
    const rawUpdatesTab = existsSync(upstreamPath)
      ? readFileSync(upstreamPath, "utf8")
      : [
          'import { h, useSubscription } from "../ui/react.js";',
          'const when = t => (t ? new Date(t).toLocaleString() : "never");',
          "export function ChangelogList({ entries = CHANGELOG, current = VERSION }) {",
          '    if (!entries.length) return h("div", { className: "uspp-empty" }, "No changelog in this build.");',
          '    return h("div", { className: "uspp-changelog" }, entries.map(e => h("div", { key: e.version, className: "uspp-section", "data-uspp-changelog-version": e.version },',
          '        h("div", { className: "uspp-row-title" }, `v${e.version}`, e.date && h("span", { className: "uspp-muted uspp-small" }, ` · ${e.date}`),',
          '            compareVersions(e.version, current) === 0 && h("span", { className: "uspp-muted uspp-small" }, " · installed")),',
          '        e.notes.length > 0 && h("ul", { className: "uspp-changelog-notes" }, e.notes.map((n, i) => h("li", { key: i }, n))))));',
          "}",
          "",
          "/** 更新日志弹窗:entries 缺省为全部 */",
          'export function openChangelog({ entries = CHANGELOG, title = "What\'s new" } = {}) {',
          '    const key = "uspp-changelog";',
          "    openModal(() => h(ModalCard, { title, subtitle: `Installed: v${VERSION}`, width: 560, onClose: () => closeModal(key) }, h(ChangelogList, { entries })), { modalKey: key });",
          "    return key;",
          "}",
        ].join("\n");
    const patchedTab = patchUpdatesTab(rawUpdatesTab);
    expect(patchedTab).toContain("const [expandedMap, setExpandedMap] = useState({});");
    expect(patchedTab).toContain("const showBulkToggle = collapsibleIds.length >= 2;");
    expect(patchedTab).toContain('"data-has-topbar": showSingleCatTopbar ? "1" : undefined');
    expect(patchedTab).toContain("uspp-changelog-item-trigger");
    expect(patchedTab).toContain("uspp-changelog-expand-all");
    expect(patchedTab).toContain("uspp-changelog-scope");
    expect(patchedTab).toContain("uspp-changelog-details");

    const rawCss = [
      ":root{--uspp-button-ghost-hover:rgb(0 0 0 / .06);}",
      ".dark{--uspp-button-ghost-hover:rgb(255 255 255 / .08);}",
      "uspp-root { position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; }",
      ".uspp-notify-stack { position: fixed; right: 16px; bottom: 16px; z-index: 2147483600; display: flex; flex-direction: column; gap: 8px; width: min(360px, calc(100vw - 32px)); pointer-events: none; }",
      ".uspp-notify { display: flex; align-items: flex-start; gap: 10px; padding: 10px 8px 10px 14px; border-radius: 14px; background: var(--uspp-surface-l2); color: var(--uspp-fg-primary); border: 1px solid var(--uspp-border-l2); box-shadow: 0 8px 32px rgb(0 0 0 / .3); font-size: 14px; pointer-events: auto; animation: uspp-fade .12s ease-out; }",
      ".uspp-notify[data-clickable] { cursor: pointer; }",
      '.uspp-notify[data-type="ERROR"] { border-color: var(--uspp-fg-danger); }',
      ".uspp-notify-text { flex: 1; min-width: 0; }",
      ".uspp-notify-title { font-weight: 600; }",
      ".uspp-notify-body { color: var(--uspp-fg-secondary); font-size: 13px; margin-top: 2px; word-break: break-word; }",
      ".uspp-changelog-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }",
    ].join("\n");
    const cssOut = patchStylesCss(rawCss);
    expect(cssOut).toContain("--uspp-scope-fg:#334155;");
    expect(cssOut).toContain("--uspp-scope-fg:#dce3f2;");
    expect(cssOut).toContain('.uspp-changelog[data-single-cat="1"]:not([data-has-topbar="1"]) { margin-top: 6px; border-top: 1px solid var(--uspp-divider); }');
    expect(cssOut).not.toContain('.uspp-changelog[data-single-cat="1"] { margin-top: 6px; border-top: 1px solid var(--uspp-divider); }');
    expect(cssOut).toContain(".uspp-changelog-scope {");
    expect(cssOut).toContain(".uspp-changelog-details {");
  });
});
