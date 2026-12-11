import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Parse inline Markdown (`**bold**` and `` `code` ``) into plain tokens.
 * Never uses innerHTML; safe to render into React/Preact VNodes.
 */
export function parseInlineMarkdown(text) {
  const input = String(text ?? "");
  if (!input) return [];
  const tokens = [];
  const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
  let last = 0;
  let m;
  while ((m = re.exec(input)) !== null) {
    if (m.index > last) tokens.push({ type: "text", value: input.slice(last, m.index) });
    if (m[1] !== undefined) tokens.push({ type: "code", value: m[1] });
    else if (m[2] !== undefined) tokens.push({ type: "bold", value: m[2] });
    last = re.lastIndex;
  }
  if (last < input.length) tokens.push({ type: "text", value: input.slice(last) });
  return tokens;
}

const INLINE_MD_HELPER = `function renderInlineMd(text) {
    const s = String(text ?? "");
    if (!s) return "";
    const out = [];
    const re = /\`([^\`\\n]+)\`|\\*\\*([^*\\n]+)\\*\\*/g;
    let last = 0, m, idx = 0;
    while ((m = re.exec(s)) !== null) {
        if (m.index > last) out.push(s.slice(last, m.index));
        if (m[1] !== undefined) out.push(h("code", { key: "c" + idx++, className: "uspp-inline-code" }, m[1]));
        else if (m[2] !== undefined) out.push(h("strong", { key: "b" + idx++, className: "uspp-inline-strong" }, m[2]));
        last = re.lastIndex;
    }
    if (last < s.length) out.push(s.slice(last));
    return out.length ? out : s;
}`;

const SETTINGS_AFTER_START_OLD = `function afterStart() {
    const changed = noteRunningVersion();
    if (changed) notify({
        title: \`\${SCRIPT_NAME} updated to v\${changed.to}\`,
        body: changed.entries.length ? \`\${changed.entries.flatMap(e => e.notes).slice(0, 2).join(" · ")}\${changed.entries.flatMap(e => e.notes).length > 2 ? " …" : ""} — click for details.\` : \`Updated from v\${changed.from}.\`,
        type: "success", duration: 12000,
        onClick: changed.entries.length ? () => openChangelog({ entries: changed.entries, title: \`What's new since v\${changed.from}\` }) : undefined,
    });
    maybeAutoCheck(announceUpdate).catch(() => { });
}`;

const SETTINGS_AFTER_START_NEW = `${INLINE_MD_HELPER}

function buildUpdateBody(changed) {
    const notes = changed.entries.flatMap(e => e.notes);
    if (!notes.length) return \`Updated from v\${changed.from}.\`;
    const shown = notes.slice(0, 2);
    const rest = notes.length - shown.length;
    return h("div", { className: "uspp-update-body" },
        h("ul", { className: "uspp-update-notes" }, shown.map((n, i) => h("li", { key: i }, renderInlineMd(n)))),
        rest > 0 && h("div", { className: "uspp-update-more" }, \`+\${rest} more \${rest === 1 ? "change" : "changes"}\`),
        h("div", { className: "uspp-update-cta" },
            h("span", { className: "uspp-update-from" }, \`from v\${changed.from}\`),
            h("span", { className: "uspp-update-link" }, "View details →")));
}

function afterStart() {
    const changed = noteRunningVersion();
    if (changed) notify({
        title: h("span", { className: "uspp-update-head" },
            h("span", { className: "uspp-update-dot", "aria-hidden": "true" }),
            h("span", null, \`\${SCRIPT_NAME} updated\`),
            h("span", { className: "uspp-update-ver" }, \`v\${changed.to}\`)),
        body: buildUpdateBody(changed),
        type: "success", duration: 12000,
        onClick: changed.entries.length ? () => openChangelog({ entries: changed.entries, title: \`What's new since v\${changed.from}\` }) : undefined,
    });
    maybeAutoCheck(announceUpdate).catch(() => { });
}`;

export function patchSettingsIndex(src) {
  let out = src;
  if (!out.includes('from "../ui/react.js"')) {
    const anchor = 'import { notify } from "../ui/notify.js";';
    if (!out.includes(anchor)) throw new Error("USPP core/settings/index.js missing notify import anchor");
    out = out.replace(anchor, `${anchor}\nimport { h } from "../ui/react.js";`);
  }
  if (!out.includes(SETTINGS_AFTER_START_OLD)) {
    throw new Error("USPP core/settings/index.js missing afterStart update notify block");
  }
  return out.replace(SETTINGS_AFTER_START_OLD, SETTINGS_AFTER_START_NEW);
}

const UPDATES_TAB_OLD = `        e.notes.length > 0 && h("ul", { className: "uspp-changelog-notes" }, e.notes.map((n, i) => h("li", { key: i }, n))))));`;
const UPDATES_TAB_NEW = `        e.notes.length > 0 && h("ul", { className: "uspp-changelog-notes" }, e.notes.map((n, i) => h("li", { key: i }, renderInlineMd(n)))))));`;

export function patchUpdatesTab(src) {
  if (!src.includes(UPDATES_TAB_OLD)) {
    throw new Error("USPP core/settings/UpdatesTab.js missing ChangelogList notes anchor");
  }
  const anchor = "const when = t =>";
  if (!src.includes(anchor)) {
    throw new Error("USPP core/settings/UpdatesTab.js missing helper anchor");
  }
  return src
    .replace(anchor, `${INLINE_MD_HELPER}\n\n${anchor}`)
    .replace(UPDATES_TAB_OLD, UPDATES_TAB_NEW);
}

const STYLES_OLD = `.uspp-notify-stack { position: fixed; right: 16px; bottom: 16px; z-index: 2147483600; display: flex; flex-direction: column; gap: 8px; width: min(360px, calc(100vw - 32px)); pointer-events: none; }
.uspp-notify { display: flex; align-items: flex-start; gap: 10px; padding: 10px 8px 10px 14px; border-radius: 14px; background: var(--uspp-surface-l2); color: var(--uspp-fg-primary); border: 1px solid var(--uspp-border-l2); box-shadow: 0 8px 32px rgb(0 0 0 / .3); font-size: 14px; pointer-events: auto; animation: uspp-fade .12s ease-out; }
.uspp-notify[data-clickable] { cursor: pointer; }
.uspp-notify[data-type="ERROR"] { border-color: var(--uspp-fg-danger); }
.uspp-notify-text { flex: 1; min-width: 0; }
.uspp-notify-title { font-weight: 600; }
.uspp-notify-body { color: var(--uspp-fg-secondary); font-size: 13px; margin-top: 2px; word-break: break-word; }`;

const STYLES_NEW = `.uspp-notify-stack { position: fixed; right: 16px; bottom: 16px; z-index: 2147483600; display: flex; flex-direction: column; gap: 8px; width: min(400px, calc(100vw - 32px)); pointer-events: none; }
.uspp-notify { display: flex; align-items: flex-start; gap: 10px; padding: 12px 10px 12px 14px; border-radius: 16px; background: var(--uspp-surface-l2); color: var(--uspp-fg-primary); border: 1px solid var(--uspp-border-l2); box-shadow: 0 10px 32px rgb(0 0 0 / .32); font-size: 14px; line-height: 1.45; pointer-events: auto; animation: uspp-fade .12s ease-out; transition: border-color .15s, background .15s; }
.uspp-notify[data-clickable] { cursor: pointer; }
.uspp-notify[data-clickable]:hover { border-color: var(--uspp-ring); }
.uspp-notify[data-type="ERROR"] { border-color: var(--uspp-fg-danger); }
.uspp-notify-text { flex: 1; min-width: 0; }
.uspp-notify-title { font-weight: 600; line-height: 1.35; }
.uspp-notify-body { color: var(--uspp-fg-secondary); font-size: 13px; line-height: 1.5; margin-top: 6px; word-break: break-word; }
.uspp-update-head { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.uspp-update-dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; flex: none; box-shadow: 0 0 0 3px rgb(34 197 94 / .18); }
.uspp-update-ver { display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 9999px; background: var(--uspp-surface-l3); color: var(--uspp-fg-primary); font: 600 11px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: .01em; }
.uspp-update-body { display: flex; flex-direction: column; gap: 8px; }
.uspp-update-notes { margin: 0; padding-left: 16px; display: flex; flex-direction: column; gap: 4px; }
.uspp-update-notes li { display: list-item; list-style: disc; }
.uspp-update-notes li::marker { color: var(--uspp-fg-tertiary); }
.uspp-update-more { font-size: 12px; color: var(--uspp-fg-tertiary); }
.uspp-update-cta { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 8px; border-top: 1px solid var(--uspp-border-l1); font-size: 12px; }
.uspp-update-from { color: var(--uspp-fg-tertiary); }
.uspp-update-link { color: var(--uspp-fg-primary); font-weight: 500; }
.uspp-inline-strong { font-weight: 600; color: var(--uspp-fg-primary); }
.uspp-inline-code { padding: 1px 5px; border-radius: 5px; background: var(--uspp-surface-l3); color: var(--uspp-fg-primary); font: 12px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; word-break: break-all; }`;

const CHANGELOG_CSS_OLD = `.uspp-changelog-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }`;
const CHANGELOG_CSS_NEW = `.uspp-changelog-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; line-height: 1.5; color: var(--uspp-fg-secondary); }`;

export function patchStylesCss(src) {
  if (!src.includes(STYLES_OLD)) {
    throw new Error("USPP core/ui/styles.css.js missing notify styles anchor");
  }
  if (!src.includes(CHANGELOG_CSS_OLD)) {
    throw new Error("USPP core/ui/styles.css.js missing changelog styles anchor");
  }
  return src.replace(STYLES_OLD, STYLES_NEW).replace(CHANGELOG_CSS_OLD, CHANGELOG_CSS_NEW);
}

export function applyUpdateUiPatches(usppDir) {
  const files = [
    [join(usppDir, "core/settings/index.js"), patchSettingsIndex],
    [join(usppDir, "core/settings/UpdatesTab.js"), patchUpdatesTab],
    [join(usppDir, "core/ui/styles.css.js"), patchStylesCss],
  ];
  for (const [file, fn] of files) {
    writeFileSync(file, fn(readFileSync(file, "utf8")));
  }
}
