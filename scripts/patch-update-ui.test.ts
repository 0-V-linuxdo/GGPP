import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  getUpdateUiStrings,
  markUpdateToastShownWithEnv,
  parseInlineMarkdown,
  patchNotifyJs,
  patchSettingsIndex,
  patchStylesCss,
  patchToastJs,
  patchUpdatesTab,
  renderInlineMdWithH,
  resolvePendingUpdateWithEnv,
  sanitizeChangelogNoteForLocale,
  UPDATE_BASE_KEY,
  UPDATE_SHOWN_KEY,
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

    const tw = getUpdateUiStrings("zh-TW");
    expect(tw.updatedTitle("GG++")).toBe("GG++ 已更新");
    expect(tw.idleHint).toBe("懸停可暫停");
    expect(tw.pausedHint).toBe("已暫停自動關閉");
    expect(tw.viewDetails).toBe("查看詳情 →");
    expect(tw.moreChanges(2)).toBe("另有 2 項更新");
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
    expect(js).toContain("uspp-ggpp-update-ver");
    expect(js).toContain("uspp-ggpp-update-summary");
    expect(js).toContain("uspp-ggpp-update-notes");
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
    expect(js).toContain("uspp-ggpp-root { position: fixed; inset: 0; z-index: 2147483500; pointer-events: none; }");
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
    expect(out).toContain("--uspp-accent:#1a73e8;--uspp-fg-warning:#e37400;");
    expect(out).toContain("--uspp-accent:#8ab4f8;--uspp-fg-warning:#fdd663;");
    expect(out).toContain(".uspp-notify { --uspp-notify-accent: var(--uspp-accent);");
    expect(out).toContain('.uspp-notify[data-type="ERROR"] { --uspp-notify-accent: var(--uspp-fg-danger); border-color: var(--uspp-fg-danger); }');
    expect(out).toContain('.uspp-notify[data-type="ERROR"][data-clickable]:hover { border-color: var(--uspp-fg-danger); }');
    expect(out).toContain('.uspp-notify[data-type="WARNING"], .uspp-notify[data-type="WARN"] { --uspp-notify-accent: var(--uspp-fg-warning);');
    expect(out).not.toContain('.uspp-notify[data-type="SUCCESS"]');
    expect(out).not.toContain("--uspp-fg-success");
    expect(out).toContain(".uspp-notify-progress { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: var(--uspp-notify-accent); opacity: .7;");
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
    expect(() => patchNotifyJs("no anchor")).toThrow();
    expect(() => patchToastJs("no anchor")).toThrow();
    expect(() => patchSettingsIndex("no anchor")).toThrow();
    expect(() => patchUpdatesTab("no anchor")).toThrow();
    expect(() => patchStylesCss("no anchor")).toThrow();
  });
});
