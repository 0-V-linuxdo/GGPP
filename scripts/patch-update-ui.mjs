import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Parse inline Markdown (`**bold**` and `` `code` ``) into plain tokens.
 * Never uses innerHTML; safe to render into React/Preact VNodes.
 */
function normalizeInlineCodeContent(raw, isDouble) {
  if (isDouble) {
    const s = String(raw ?? "");
    return s.length >= 2 && s.startsWith(" ") && s.endsWith(" ") && s.trim().length > 0 ? s.slice(1, -1) : s;
  }
  return String(raw ?? "").replace(/\\`/g, "`");
}

export function parseInlineMarkdown(text) {
  const input = String(text ?? "");
  if (!input) return [];
  const tokens = [];
  const re =
    /``((?:(?!``)[^\n])+)``|`((?:\\`|[^`\n])+)`|\*\*((?:``(?:(?!``)[^\n])+``|`(?:\\`|[^`\n])+`|[^*\n])+)\*\*/g;
  let last = 0;
  let m;
  while ((m = re.exec(input)) !== null) {
    if (m.index > last) tokens.push({ type: "text", value: input.slice(last, m.index) });
    if (m[1] !== undefined) {
      tokens.push({ type: "code", value: normalizeInlineCodeContent(m[1], true) });
    } else if (m[2] !== undefined) {
      tokens.push({ type: "code", value: normalizeInlineCodeContent(m[2], false) });
    } else if (m[3] !== undefined) {
      const inner = m[3];
      if (!inner.includes("`")) {
        tokens.push({ type: "bold", value: inner });
      } else {
        const codeRe = /``((?:(?!``)[^\n])+)``|`((?:\\`|[^`\n])+)`/g;
        let cLast = 0;
        let cm;
        while ((cm = codeRe.exec(inner)) !== null) {
          if (cm.index > cLast) tokens.push({ type: "bold", value: inner.slice(cLast, cm.index) });
          const val =
            cm[1] !== undefined
              ? normalizeInlineCodeContent(cm[1], true)
              : normalizeInlineCodeContent(cm[2], false);
          tokens.push({ type: "bold_code", value: val });
          cLast = codeRe.lastIndex;
        }
        if (cLast < inner.length) tokens.push({ type: "bold", value: inner.slice(cLast) });
      }
    }
    last = re.lastIndex;
  }
  if (last < input.length) tokens.push({ type: "text", value: input.slice(last) });
  return tokens;
}

/**
 * Strip bilingual Chinese glosses (e.g. ` (等完全结束)`, ` / 发送时机`, ` = \`等完全结束\``)
 * from English changelog bullets when the active UI locale is non-Chinese.
 */
export function sanitizeChangelogNoteForLocale(note, lang) {
  const s = String(note ?? "");
  if (!s) return "";
  const raw = String(
    lang ??
      (typeof document !== "undefined" && document.documentElement && document.documentElement.lang) ??
      (typeof navigator !== "undefined" && navigator.language) ??
      "en",
  ).trim();
  if (/^zh\b/i.test(raw)) return s;
  // Normalize simple inline LaTeX `$O(\text{depth})$` -> `O(depth)` for plain UI rendering
  let out = s.replace(/\$([^$\n]*?)\\text\{([^}]*)\}([^$\n]*?)\$/g, "$1$2$3");
  if (!/[\u3400-\u9fff\uf900-\ufaff]/.test(out)) return out;

  const cjkRe = /[\u3400-\u9fff\uf900-\ufaff]/;
  const cleanBilingualInsideSpan = (inner) => {
    if (!cjkRe.test(inner)) return inner;
    // If span has slash-separated parts (not HTML `</tag>`) where at least one part is pure ASCII, keep only pure-ASCII parts
    if (inner.includes("/") && !/<\/[a-z]/i.test(inner)) {
      const parts = inner.split(/\s*\/\s*/);
      const asciiParts = parts.filter((p) => p && !cjkRe.test(p));
      if (asciiParts.length > 0 && asciiParts.length < parts.length) {
        return asciiParts.join(" / ");
      }
    }
    return inner;
  };

  // 1. Clean bilingual slash pairs inside double quotes first (preserves `aria-label="移除/Remove ..."` -> `aria-label="Remove ..."`), then backticks
  out = out.replace(/"([^"\n]+)"/g, (full, inner) => {
    const cleaned = cleanBilingualInsideSpan(inner);
    return cleaned !== inner ? `"${cleaned}"` : full;
  });
  out = out.replace(/`((?:\\`|[^`\n])+)`/g, (full, inner) => {
    const cleaned = cleanBilingualInsideSpan(inner);
    return cleaned !== inner ? `\`${cleaned}\`` : full;
  });

  // 2. Remove explicit `<sep> (Simplified|Traditional) Chinese (label)? <CJK token>` clauses (e.g. ` / Simplified Chinese \`"分享"\``)
  out = out.replace(
    /\s*(?:\/|,|\band\b|\bor\b)?\s*(?:Simplified\s+Chinese|Traditional\s+Chinese|Chinese)(?:\s+labels?)?\s+(?:`(?:\\`|[^`\n])*[\u3400-\u9fff\uf900-\ufaff](?:\\`|[^`\n])*`|"[^"\n]*[\u3400-\u9fff\uf900-\ufaff][^"\n]*"|“[^”\n]*[\u3400-\u9fff\uf900-\ufaff][^”\n]*”)/gi,
    "",
  );

  // 3. Remove ` / <CJK-backtick> ↔ <CJK-backtick>` toggle glosses (e.g. ` / \`显示推荐 (N)\` ↔ \`隐藏推荐\``)
  const cjkCodeOrQuote =
    "(?:`(?:\\\\`|[^`\\n])*[\\u3400-\\u9fff\\uf900-\\ufaff](?:\\\\`|[^`\\n])*`|\"[^\"\\n]*[\\u3400-\\u9fff\\uf900-\\ufaff][^\"\\n]*\"|“[^”\\n]*[\\u3400-\\u9fff\\uf900-\\ufaff][^”\\n]*”|'[^'\\n]*[\\u3400-\\u9fff\\uf900-\\ufaff][^'\\n]*')";
  out = out.replace(new RegExp(`\\s*\\/\\s*${cjkCodeOrQuote}(?:\\s*[↔/|,，、]\\s*${cjkCodeOrQuote})*`, "g"), "");
  out = out.replace(new RegExp(`${cjkCodeOrQuote}(?:\\s*[↔/|,，、]\\s*${cjkCodeOrQuote})*\\s*\\/\\s*`, "g"), "");

  // 4. Remove whitespace-delimited ` = <CJK token>` glosses (never matches HTML `attr="...` because whitespace is required around `=`)
  out = out.replace(
    new RegExp(`\\s+=\\s+(?:${cjkCodeOrQuote}|[^\\s()\\[\\]/,;:]*[\\u3400-\\u9fff\\uf900-\\ufaff][^\\s()\\[\\]/,;:]*)`, "g"),
    "",
  );

  // 5. Remove standalone CJK-bearing code/quoted literals (keep pure-ASCII prefix like `@Webcodex @Ego(lite) MCP` if any, or drop pure-CJK glosses)
  out = out.replace(new RegExp(cjkCodeOrQuote, "g"), (tok) => {
    const wrapper = tok[0];
    if (wrapper === "`") {
      const inner = tok.slice(1, -1);
      // If it starts with ASCII @mention or command before CJK prose, keep the ASCII prefix; otherwise drop the CJK literal
      const m = inner.match(/^(@[A-Za-z0-9_.() -]+?)\s+[\u3400-\u9fff\uf900-\ufaff]/);
      if (m) return `\`${m[1].trim()} ...\``;
    }
    return "";
  });

  // 6. Remove remaining bare CJK runs (and any immediately attached slash/arrow gloss separators)
  out = out.replace(/\s*\/\s*[^\s()[\]/,;:]*[\u3400-\u9fff\uf900-\ufaff][^\s()[\]/,;:]*/g, "");
  out = out.replace(/[^\s()[\]/,;:]*[\u3400-\u9fff\uf900-\ufaff][^\s()[\]/,;:]*\s*\/\s*/g, "");
  out = out.replace(/[\u3400-\u9fff\uf900-\ufaff，。、；：“”‘’（）【】《》]+/g, "");

  // 7. Tidy residual punctuation, connectors, and empty parens/brackets
  for (let pass = 0; pass < 3; pass++) {
    out = out
      .replace(/\(\s*(?:,|\/|&|\band\b|\bor\b|↔)+\s*/gi, "(")
      .replace(/\s*(?:,|\/|&|\band\b|\bor\b|↔)+\s*\)/gi, ")")
      .replace(/\(\s*(default|optional)\s*\)/gi, "($1)")
      .replace(/\s*[（(][\s/|,;&↔-]*[)）]/g, "")
      .replace(/(?:\s*[/↔]\s*){2,}/g, " ")
      .replace(/\s+(?:\/|&|↔)\s+(?:\/|&|↔)\s+/g, " ")
      .replace(/\b(plus|and|or|like|such as|including)\s+(?:&|\/|,)\s+/gi, "$1 ")
      .replace(/,\s*,+/g, ",")
      .replace(/\s+([,;:?!]|\.(?!\.))/g, "$1")
      .replace(/ {2,}/g, " ")
      .trim();
  }
  return out;
}

/**
 * Resolve localized strings for the update notification toast based on active page/browser language.
 */
export function getUpdateUiStrings(lang) {
  const raw = String(
    lang ??
      (typeof document !== "undefined" && document.documentElement?.lang) ??
      (typeof navigator !== "undefined" && navigator.language) ??
      "en",
  ).trim();
  const zhHant = /^zh-(?:tw|hk|mo|hant)\b/i.test(raw);
  if (zhHant) {
    return {
      updatedTitle: (name) => `${name} 已更新`,
      updatedFrom: (from) => `已從 v${from} 更新。`,
      moreChanges: (n) => `另有 ${n} 項更新`,
      idleHint: "懸停可暫停",
      pausedHint: "已暫停自動關閉",
      viewDetails: "查看詳情 →",
      changelogTitle: (from) => `v${from} 之後的更新內容`,
      closeLabel: "關閉",
    };
  }
  const zh = /^zh\b/i.test(raw);
  if (zh) {
    return {
      updatedTitle: (name) => `${name} 已更新`,
      updatedFrom: (from) => `已从 v${from} 更新。`,
      moreChanges: (n) => `另有 ${n} 项更新`,
      idleHint: "悬停可暂停",
      pausedHint: "已暂停自动关闭",
      viewDetails: "查看详情 →",
      changelogTitle: (from) => `v${from} 之后的更新内容`,
      closeLabel: "关闭",
    };
  }
  return {
    updatedTitle: (name) => `${name} updated`,
    updatedFrom: (from) => `Updated from v${from}.`,
    moreChanges: (n) => `+${n} more ${n === 1 ? "change" : "changes"}`,
    idleHint: "Hover to pause",
    pausedHint: "Auto-close paused",
    viewDetails: "View details →",
    changelogTitle: (from) => `What's new since v${from}`,
    closeLabel: "Close",
  };
}

function renderInlineCodeSegments(seg, keyPrefix) {
  const codeRe = /``((?:(?!``)[^\n])+)``|`((?:\\`|[^`\n])+)`/g;
  let cLast = 0;
  let cm;
  let subIdx = 0;
  const parts = [];
  while ((cm = codeRe.exec(seg)) !== null) {
    if (cm.index > cLast) parts.push(seg.slice(cLast, cm.index));
    const val =
      cm[1] !== undefined
        ? normalizeInlineCodeContent(cm[1], true)
        : normalizeInlineCodeContent(cm[2], false);
    const cls = val.length <= 22 ? "uspp-inline-code uspp-inline-code-nowrap" : "uspp-inline-code";
    // eslint-disable-next-line no-undef
    parts.push(h("code", { key: keyPrefix + subIdx++, className: cls }, val));
    cLast = codeRe.lastIndex;
  }
  if (!parts.length) return seg;
  if (cLast < seg.length) parts.push(seg.slice(cLast));
  return parts;
}

export function renderInlineMdWithH(text, hFn) {
  const prevH = globalThis.h;
  if (typeof hFn === "function") globalThis.h = hFn;
  try {
    return renderInlineMd(text);
  } finally {
    if (typeof hFn === "function") {
      if (prevH === undefined) delete globalThis.h;
      else globalThis.h = prevH;
    }
  }
}

function renderInlineMd(text) {
  const s = sanitizeChangelogNoteForLocale(text);
  if (!s) return "";
  const out = [];
  const re =
    /``((?:(?!``)[^\n])+)``|`((?:\\`|[^`\n])+)`|\*\*((?:``(?:(?!``)[^\n])+``|`(?:\\`|[^`\n])+`|[^*\n])+)\*\*/g;
  let last = 0;
  let m;
  let idx = 0;
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) out.push(s.slice(last, m.index));
    if (m[1] !== undefined || m[2] !== undefined) {
      const val =
        m[1] !== undefined
          ? normalizeInlineCodeContent(m[1], true)
          : normalizeInlineCodeContent(m[2], false);
      const cls = val.length <= 22 ? "uspp-inline-code uspp-inline-code-nowrap" : "uspp-inline-code";
      // eslint-disable-next-line no-undef
      out.push(h("code", { key: "c" + idx++, className: cls }, val));
    } else if (m[3] !== undefined) {
      const cur = idx++;
      // eslint-disable-next-line no-undef
      out.push(
        h(
          "strong",
          { key: "b" + cur, className: "uspp-inline-strong" },
          renderInlineCodeSegments(m[3], "bc" + cur + "_"),
        ),
      );
    }
    last = re.lastIndex;
  }
  if (last < s.length) out.push(s.slice(last));
  return out.length ? out : s;
}

const INLINE_MD_HELPER = [
  normalizeInlineCodeContent.toString(),
  sanitizeChangelogNoteForLocale.toString().replace(/^export\s+/, ""),
  renderInlineCodeSegments.toString(),
  renderInlineMd.toString(),
].join("\n\n");

const UPDATE_I18N_HELPER = `function getUpdateUiStrings() {
    const raw = String(
        (typeof document !== "undefined" && document.documentElement && document.documentElement.lang) ||
        (typeof navigator !== "undefined" && navigator.language) ||
        "en"
    ).trim();
    if (/^zh-(?:tw|hk|mo|hant)\\b/i.test(raw)) {
        return {
            updatedTitle: name => \`\${name} 已更新\`,
            updatedFrom: from => \`已從 v\${from} 更新。\`,
            moreChanges: n => \`另有 \${n} 項更新\`,
            idleHint: "懸停可暫停",
            pausedHint: "已暫停自動關閉",
            viewDetails: "查看詳情 →",
            changelogTitle: from => \`v\${from} 之後的更新內容\`,
        };
    }
    if (/^zh\\b/i.test(raw)) {
        return {
            updatedTitle: name => \`\${name} 已更新\`,
            updatedFrom: from => \`已从 v\${from} 更新。\`,
            moreChanges: n => \`另有 \${n} 项更新\`,
            idleHint: "悬停可暂停",
            pausedHint: "已暂停自动关闭",
            viewDetails: "查看详情 →",
            changelogTitle: from => \`v\${from} 之后的更新内容\`,
        };
    }
    return {
        updatedTitle: name => \`\${name} updated\`,
        updatedFrom: from => \`Updated from v\${from}.\`,
        moreChanges: n => \`+\${n} more \${n === 1 ? "change" : "changes"}\`,
        idleHint: "Hover to pause",
        pausedHint: "Auto-close paused",
        viewDetails: "View details →",
        changelogTitle: from => \`What's new since v\${from}\`,
    };
}`;

const NOTIFY_JS_OLD = `export function notify(opts = {}) {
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
}`;

const NOTIFY_JS_NEW = `export function notify(opts = {}) {
    const duration = opts.duration ?? 5000;
    const isDocHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
    const n = { id: ++seq, at: Date.now(), type: String(opts.type || "INFO").toUpperCase(), title: opts.title ?? SCRIPT_NAME, body: opts.body ?? "", icon: opts.icon, onClick: opts.onClick, onMounted: opts.onMounted, mountedCalled: false, domMounted: false, mountEl: null, mountTimer: null, plugin: opts.plugin, duration, remaining: duration, startedAt: 0, timer: null, paused: false, hoverPaused: false, visHandler: null };
    const clearMountTimer = () => {
        if (n.mountTimer) {
            clearTimeout(n.mountTimer);
            n.mountTimer = null;
        }
    };
    const cleanupVis = () => {
        clearMountTimer();
        if (n.visHandler && typeof document !== "undefined") {
            try { document.removeEventListener("visibilitychange", n.visHandler); } catch { /* ignore */ }
            n.visHandler = null;
        }
    };
    const commitMounted = () => {
        clearMountTimer();
        if (n.mountedCalled || !n.domMounted || !shown.includes(n)) return;
        n.mountedCalled = true;
        if (typeof n.onMounted === "function") {
            try { n.onMounted(); } catch { /* ignore */ }
        }
    };
    const scheduleMountCommit = () => {
        if (n.mountedCalled || !n.domMounted || n.mountTimer || isDocHidden() || !shown.includes(n)) return;
        const commitDelay = duration > 0 ? Math.min(600, Math.max(50, Math.floor(duration / 4))) : 600;
        n.mountTimer = setTimeout(() => {
            n.mountTimer = null;
            if (!shown.includes(n) || isDocHidden()) return;
            if (n.mountEl && n.mountEl.isConnected === false) {
                ensureRoot({ interactive: true });
                scheduleMountCommit();
                return;
            }
            commitMounted();
        }, commitDelay);
    };
    const close = () => {
        cleanupVis();
        if (n.timer) { clearTimeout(n.timer); n.timer = null; }
        if (!shown.includes(n)) return;
        shown = shown.filter(x => x !== n);
        emit();
    };
    const startTimer = () => {
        if (duration <= 0 || n.timer || n.paused || !n.domMounted || isDocHidden()) return;
        if (n.remaining <= 0) { close(); return; }
        n.startedAt = Date.now();
        n.timer = setTimeout(close, n.remaining);
    };
    const pauseTimerInternal = () => {
        if (isDocHidden()) clearMountTimer();
        if (n.timer) {
            clearTimeout(n.timer);
            n.timer = null;
            n.remaining = Math.max(0, n.remaining - (Date.now() - n.startedAt));
        }
        if (!n.paused) {
            n.paused = true;
            emit();
        }
    };
    const syncTimerState = () => {
        if (n.hoverPaused || isDocHidden()) {
            pauseTimerInternal();
            return;
        }
        if (n.paused) {
            n.paused = false;
            emit();
        }
        if (n.domMounted && !n.mountedCalled) {
            scheduleMountCommit();
        }
        startTimer();
    };
    n.close = close;
    n.commitMounted = commitMounted;
    n.pause = () => {
        n.hoverPaused = true;
        pauseTimerInternal();
    };
    n.resume = () => {
        n.hoverPaused = false;
        syncTimerState();
    };
    n.markDomMounted = el => {
        if (!el) return;
        n.mountEl = el;
        if (n.domMounted) return;
        n.domMounted = true;
        setTimeout(() => {
            if (!shown.includes(n)) return;
            syncTimerState();
        }, 0);
    };
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        n.visHandler = () => syncTimerState();
        document.addEventListener("visibilitychange", n.visHandler, { passive: true });
        if (isDocHidden()) n.paused = true;
    }
    history.unshift(n);
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
    shown = [n, ...shown].slice(0, MAX_SHOWN);
    ensureRoot({ interactive: true });
    setTimeout(() => { if (shown.includes(n)) ensureRoot({ interactive: true }); }, 400);
    setTimeout(() => { if (shown.includes(n)) ensureRoot({ interactive: true }); }, 1500);
    emit();
    if (opts.system) sendSystem(n);
    return close;
}`;

const NOTIFY_HOST_OLD = `function NotifyHost() {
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

const NOTIFY_HOST_NEW = `let notifyStackEl = null;
let notifyStackRo = null;
function syncNotifyOffsetVar(el) {
    try {
        const docEl = typeof document !== "undefined" ? document.documentElement : null;
        if (!docEl?.style) return;
        if (!el || !shown.length) {
            docEl.style.removeProperty("--ggpp-notify-stack-offset");
            return;
        }
        const hPx = Math.ceil(el.getBoundingClientRect?.().height || el.offsetHeight || 0);
        if (hPx > 0) docEl.style.setProperty("--ggpp-notify-stack-offset", \`\${hPx + 10}px\`);
        else docEl.style.removeProperty("--ggpp-notify-stack-offset");
    } catch { /* ignore */ }
}
function bindNotifyStackRef(el) {
    if (notifyStackEl === el) {
        syncNotifyOffsetVar(el);
        return;
    }
    if (notifyStackRo) {
        try { notifyStackRo.disconnect(); } catch { /* ignore */ }
        notifyStackRo = null;
    }
    notifyStackEl = el;
    if (el) {
        for (const item of shown) {
            if (item && typeof item.markDomMounted === "function") item.markDomMounted(el);
        }
    }
    syncNotifyOffsetVar(el);
    if (el && typeof ResizeObserver === "function") {
        notifyStackRo = new ResizeObserver(() => syncNotifyOffsetVar(notifyStackEl));
        try { notifyStackRo.observe(el); } catch { /* ignore */ }
    }
}

function NotifyHost() {
    useSubscription(subscribeNotifications);
    if (!shown.length) { bindNotifyStackRef(null); return null; }
    const rawLang = typeof document !== "undefined" ? String(document.documentElement?.lang || navigator?.language || "") : "";
    const closeAria = /^zh-(?:tw|hk|mo|hant)\\b/i.test(rawLang) ? "關閉" : /^zh\\b/i.test(rawLang) ? "关闭" : "Close";
    return h("div", { className: "uspp-notify-stack", ref: bindNotifyStackRef }, shown.map(n => h("div", {
        key: n.id, ref: n.markDomMounted, className: "uspp-notify", "data-type": n.type, role: "status",
        "data-clickable": n.onClick ? "" : undefined,
        "data-paused": n.paused ? "" : undefined,
        onMouseEnter: n.pause,
        onMouseLeave: n.resume,
        onClick: () => { if (!n.onClick) return; if (typeof n.commitMounted === "function") n.commitMounted(); try { n.onClick(); } catch (e) { logger.error("通知点击处理出错", e); } n.close ? n.close() : (shown = shown.filter(x => x !== n), emit()); },
    },
    h("div", { className: "uspp-notify-head" },
        n.icon && h("div", { className: "uspp-notify-icon" }, typeof n.icon === "function" ? h(n.icon, { size: 5 }) : n.icon),
        h("div", { className: "uspp-notify-title" }, n.title),
        h("button", { type: "button", className: "uspp-btn uspp-btn-icon uspp-notify-close", "aria-label": closeAria, onClick: e => { e.stopPropagation(); if (typeof n.commitMounted === "function") n.commitMounted(); n.close ? n.close() : (shown = shown.filter(x => x !== n), emit()); } }, h(CloseIcon, { size: 3.5 }))),
    n.body && h("div", { className: "uspp-notify-body" }, n.body),
    n.duration > 0 && h("div", { className: "uspp-notify-progress", style: { animationDuration: \`\${n.duration}ms\` } }))));
}`;

export function patchNotifyJs(src) {
  if (!src.includes(NOTIFY_JS_OLD)) {
    throw new Error("USPP core/ui/notify.js missing notify() anchor");
  }
  if (!src.includes(NOTIFY_HOST_OLD)) {
    throw new Error("USPP core/ui/notify.js missing NotifyHost() anchor");
  }
  return src.replace(NOTIFY_JS_OLD, () => NOTIFY_JS_NEW).replace(NOTIFY_HOST_OLD, () => NOTIFY_HOST_NEW);
}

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

export const UPDATE_SHOWN_KEY = "ggpp:updateToastShown";
export const UPDATE_BASE_KEY = "ggpp:updateToastFrom";

function isValidVersionToken(v) {
  return typeof v === "string" && /^\d+\.\d+/.test(v.trim().replace(/^v/i, ""));
}

function normalizeVersionToken(v) {
  return isValidVersionToken(v) ? v.trim().replace(/^v/i, "") : null;
}

export function resolvePendingUpdateWithEnv(env) {
  const {
    version,
    plainSettings,
    settingsProxy,
    storage,
    changelog,
    compareVersions: cmp,
    noteRunningVersion: noteVer,
  } = env;
  const current = normalizeVersionToken(String(version ?? ""));
  if (!current) return null;

  const ensureSys = () => {
    try {
      if (plainSettings && typeof plainSettings === "object") {
        plainSettings.plugins ??= {};
        plainSettings.plugins.Settings ??= {};
      }
      if (settingsProxy?.plugins?.Settings && typeof settingsProxy.plugins.Settings === "object") {
        return settingsProxy.plugins.Settings;
      }
      return plainSettings?.plugins?.Settings ?? null;
    } catch {
      return null;
    }
  };

  const lsGet = (k) => {
    try {
      return storage ? storage.getItem(k) : null;
    } catch {
      return null;
    }
  };
  const lsSet = (k, v) => {
    try {
      if (storage) storage.setItem(k, v);
    } catch {
      /* ignore */
    }
  };
  const lsDel = (k) => {
    try {
      if (storage) storage.removeItem(k);
    } catch {
      /* ignore */
    }
  };

  const plainSys = plainSettings?.plugins?.Settings ?? null;
  const plainPrev = normalizeVersionToken(plainSys?.lastVersion);
  let gmShown = normalizeVersionToken(plainSys?.updateToastShown);
  let gmBase = normalizeVersionToken(plainSys?.updateToastFrom);
  let lsShown = normalizeVersionToken(lsGet(UPDATE_SHOWN_KEY));
  let lsBase = normalizeVersionToken(lsGet(UPDATE_BASE_KEY));

  // 1. Downgrade / rollback normalization: clamp any higher `updateToastShown` down to `current`
  // and clear stale `>= current` pending bases so later upgrades are never swallowed.
  const gmDowngraded = Boolean(plainPrev && cmp(plainPrev, current) > 0);
  if (gmShown && cmp(gmShown, current) > 0) {
    const sys = ensureSys();
    if (sys) sys.updateToastShown = current;
    gmShown = current;
  }
  if (gmBase && cmp(gmBase, current) >= 0) {
    const sys = ensureSys();
    if (sys && "updateToastFrom" in sys) delete sys.updateToastFrom;
    gmBase = null;
  }
  if (lsShown && cmp(lsShown, current) > 0) {
    lsSet(UPDATE_SHOWN_KEY, current);
    lsShown = current;
  }
  if (lsBase && cmp(lsBase, current) >= 0) {
    lsDel(UPDATE_BASE_KEY);
    lsBase = null;
  }
  if (gmDowngraded) {
    const sys = ensureSys();
    if (sys) sys.updateToastShown = current;
    lsSet(UPDATE_SHOWN_KEY, current);
    lsDel(UPDATE_BASE_KEY);
    noteVer();
    return null;
  }

  // 2. Authoritative GM upgrade detection: when GM `lastVersion < current`, the userscript
  // manager itself just upgraded. Shared page `localStorage` (`ggpp:updateToastShown`)
  // must never suppress the update toast.
  const gmUpgraded = Boolean(plainPrev && cmp(current, plainPrev) > 0);
  const hasGmHistory = Boolean(plainPrev || gmShown || gmBase);

  if (!gmUpgraded) {
    if (gmShown === current) {
      if (gmBase) {
        const sys = ensureSys();
        if (sys && "updateToastFrom" in sys) delete sys.updateToastFrom;
      }
      lsSet(UPDATE_SHOWN_KEY, current);
      lsDel(UPDATE_BASE_KEY);
      noteVer();
      return null;
    }
    if (!gmShown && !gmBase && !lsBase && lsShown === current && (!hasGmHistory || plainPrev === current)) {
      if (plainPrev === current) {
        const sys = ensureSys();
        if (sys) sys.updateToastShown = current;
      }
      lsDel(UPDATE_BASE_KEY);
      noteVer();
      return null;
    }
  }

  // 3. Resolve oldest unacknowledged base `< current`, preferring GM-backed `gmShown`/`gmBase`.
  const effectiveShown = gmShown ?? lsShown;
  const effectiveBase = gmBase ?? (lsBase && (!gmShown || cmp(lsBase, gmShown) >= 0) ? lsBase : null);
  const candidates = [plainPrev, effectiveBase, effectiveShown]
    .filter((v) => v && cmp(current, v) > 0)
    .sort(cmp);

  if (!candidates.length) {
    const direct = noteVer();
    if (!direct) {
      const sys = ensureSys();
      if (sys && !gmShown) sys.updateToastShown = current;
      lsSet(UPDATE_SHOWN_KEY, current);
      lsDel(UPDATE_BASE_KEY);
      return null;
    }
    const fromVer = String(direct.from);
    const sys = ensureSys();
    if (sys) sys.updateToastFrom = fromVer;
    if (lsShown === current) lsSet(UPDATE_SHOWN_KEY, fromVer);
    lsSet(UPDATE_BASE_KEY, fromVer);
    return direct;
  }

  const baseFrom = candidates[0];
  const sys = ensureSys();
  if (sys) sys.updateToastFrom = baseFrom;
  if (lsShown === current) lsSet(UPDATE_SHOWN_KEY, baseFrom);
  lsSet(UPDATE_BASE_KEY, baseFrom);
  noteVer();
  const entries = (Array.isArray(changelog) ? changelog : []).filter(
    (e) => cmp(e.version, baseFrom) > 0 && cmp(e.version, current) <= 0,
  );
  return { from: baseFrom, to: current, entries };
}

export function markUpdateToastShownWithEnv(version, env) {
  const v = normalizeVersionToken(String(version ?? ""));
  if (!v) return;
  const { plainSettings, settingsProxy, storage } = env;
  try {
    if (plainSettings && typeof plainSettings === "object") {
      plainSettings.plugins ??= {};
      plainSettings.plugins.Settings ??= {};
    }
    const sys =
      settingsProxy?.plugins?.Settings && typeof settingsProxy.plugins.Settings === "object"
        ? settingsProxy.plugins.Settings
        : plainSettings?.plugins?.Settings ?? null;
    if (sys) {
      sys.updateToastShown = v;
      if ("updateToastFrom" in sys) delete sys.updateToastFrom;
    }
  } catch {
    /* ignore */
  }
  try {
    if (storage) {
      storage.setItem(UPDATE_SHOWN_KEY, v);
      storage.removeItem(UPDATE_BASE_KEY);
    }
  } catch {
    /* ignore storage errors */
  }
}

const UPDATE_VERSION_STATE_HELPER = [
  `const UPDATE_SHOWN_KEY = ${JSON.stringify(UPDATE_SHOWN_KEY)};`,
  `const UPDATE_BASE_KEY = ${JSON.stringify(UPDATE_BASE_KEY)};`,
  isValidVersionToken.toString(),
  normalizeVersionToken.toString(),
  resolvePendingUpdateWithEnv.toString().replace(/^export\s+/, ""),
  markUpdateToastShownWithEnv.toString().replace(/^export\s+/, ""),
].join("\n\n");

const SETTINGS_AFTER_START_NEW = `${INLINE_MD_HELPER}

${UPDATE_I18N_HELPER}

${UPDATE_VERSION_STATE_HELPER}

function buildUpdateBody(changed, t) {
    const notes = changed.entries.flatMap(e => e.notes);
    if (!notes.length) return t.updatedFrom(changed.from);
    const shown = notes.slice(0, 2);
    const rest = notes.length - shown.length;
    return h("div", { className: "uspp-update-body" },
        shown.length === 1
            ? h("p", { className: "uspp-update-summary" }, renderInlineMd(shown[0]))
            : h("ul", { className: "uspp-update-notes" }, shown.map((n, i) => h("li", { key: i }, renderInlineMd(n)))),
        rest > 0 && h("div", { className: "uspp-update-more" }, t.moreChanges(rest)),
        h("div", { className: "uspp-update-cta" },
            h("span", { className: "uspp-update-status" },
                h("span", { className: "uspp-update-hint-idle" }, t.idleHint),
                h("span", { className: "uspp-update-hint-paused" }, t.pausedHint)),
            h("span", { className: "uspp-update-link" }, t.viewDetails)));
}

let afterStartRan = false;
let autoCheckRan = false;
let waitingForVisibleUpdateToast = false;

function getSafeLocalStorage() {
    try {
        return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
        return null;
    }
}

function resolvePendingUpdateInfo() {
    return resolvePendingUpdateWithEnv({
        version: VERSION,
        plainSettings: PlainSettings,
        settingsProxy: Settings,
        storage: getSafeLocalStorage(),
        changelog: CHANGELOG,
        compareVersions,
        noteRunningVersion,
    });
}

function markUpdateToastShown(version) {
    markUpdateToastShownWithEnv(version, {
        plainSettings: PlainSettings,
        settingsProxy: Settings,
        storage: getSafeLocalStorage(),
    });
}

function runForegroundUpdateToast() {
    if (afterStartRan) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        if (!waitingForVisibleUpdateToast && typeof document.addEventListener === "function") {
            waitingForVisibleUpdateToast = true;
            const onVis = () => {
                if (document.visibilityState === "hidden") return;
                document.removeEventListener("visibilitychange", onVis);
                waitingForVisibleUpdateToast = false;
                runForegroundUpdateToast();
            };
            document.addEventListener("visibilitychange", onVis, { passive: true });
        }
        return;
    }
    afterStartRan = true;
    const changed = resolvePendingUpdateInfo();
    if (changed) {
        const t = getUpdateUiStrings();
        const verLabel = changed.from ? \`v\${changed.from} → v\${changed.to}\` : \`v\${changed.to}\`;
        notify({
            title: h("span", { className: "uspp-update-head" },
                h("span", { className: "uspp-update-dot", "aria-hidden": "true" }),
                h("span", null, t.updatedTitle(SCRIPT_NAME)),
                h("span", { className: "uspp-update-ver" }, verLabel)),
            body: buildUpdateBody(changed, t),
            type: "success", duration: 12000,
            onMounted: () => markUpdateToastShown(changed.to),
            onClick: changed.entries.length ? () => openChangelog({ entries: changed.entries, title: t.changelogTitle(changed.from) }) : undefined,
        });
    }
}

function afterStart() {
    runForegroundUpdateToast();
    if (!autoCheckRan) {
        autoCheckRan = true;
        maybeAutoCheck(announceUpdate).catch(() => { });
    }
}`;

export function patchSettingsIndex(src) {
  let out = src;
  if (!out.includes('from "../ui/react.js"')) {
    const anchor = 'import { notify } from "../ui/notify.js";';
    if (!out.includes(anchor)) throw new Error("USPP core/settings/index.js missing notify import anchor");
    out = out.replace(anchor, `${anchor}\nimport { h } from "../ui/react.js";`);
  }
  if (!out.includes("VERSION") && out.includes('import { SCRIPT_NAME, SUPPORT_URL, W, GM } from "../env.js";')) {
    out = out.replace(
      'import { SCRIPT_NAME, SUPPORT_URL, W, GM } from "../env.js";',
      'import { SCRIPT_NAME, SUPPORT_URL, W, GM, VERSION } from "../env.js";',
    );
  }
  if (out.includes('import { SettingsStore } from "../lib/settings.js";')) {
    out = out.replace(
      'import { SettingsStore } from "../lib/settings.js";',
      'import { Settings, SettingsStore, PlainSettings } from "../lib/settings.js";',
    );
  } else if (out.includes('import { SettingsStore, PlainSettings } from "../lib/settings.js";')) {
    out = out.replace(
      'import { SettingsStore, PlainSettings } from "../lib/settings.js";',
      'import { Settings, SettingsStore, PlainSettings } from "../lib/settings.js";',
    );
  }
  if (
    !out.includes("CHANGELOG") &&
    out.includes('import { canUpdate, checkForUpdate, installUpdate, noteRunningVersion, maybeAutoCheck } from "../lib/updater.js";')
  ) {
    out = out.replace(
      'import { canUpdate, checkForUpdate, installUpdate, noteRunningVersion, maybeAutoCheck } from "../lib/updater.js";',
      'import { canUpdate, checkForUpdate, installUpdate, noteRunningVersion, maybeAutoCheck, CHANGELOG, compareVersions } from "../lib/updater.js";',
    );
  }
  if (!out.includes(SETTINGS_AFTER_START_OLD)) {
    throw new Error("USPP core/settings/index.js missing afterStart update notify block");
  }
  return out.replace(SETTINGS_AFTER_START_OLD, () => SETTINGS_AFTER_START_NEW);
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
    .replace(anchor, () => `${INLINE_MD_HELPER}\n\n${anchor}`)
    .replace(UPDATES_TAB_OLD, () => UPDATES_TAB_NEW);
}

const LIGHT_TOKEN_OLD = `--uspp-button-ghost-hover:rgb(0 0 0 / .06);`;
const LIGHT_TOKEN_NEW = `--uspp-button-ghost-hover:rgb(0 0 0 / .06);--uspp-accent:#1a73e8;--uspp-fg-warning:#e37400;`;
const DARK_TOKEN_OLD = `--uspp-button-ghost-hover:rgb(255 255 255 / .08);`;
const DARK_TOKEN_NEW = `--uspp-button-ghost-hover:rgb(255 255 255 / .08);--uspp-accent:#8ab4f8;--uspp-fg-warning:#fdd663;`;

const STYLES_OLD = `.uspp-notify-stack { position: fixed; right: 16px; bottom: 16px; z-index: 2147483600; display: flex; flex-direction: column; gap: 8px; width: min(360px, calc(100vw - 32px)); pointer-events: none; }
.uspp-notify { display: flex; align-items: flex-start; gap: 10px; padding: 10px 8px 10px 14px; border-radius: 14px; background: var(--uspp-surface-l2); color: var(--uspp-fg-primary); border: 1px solid var(--uspp-border-l2); box-shadow: 0 8px 32px rgb(0 0 0 / .3); font-size: 14px; pointer-events: auto; animation: uspp-fade .12s ease-out; }
.uspp-notify[data-clickable] { cursor: pointer; }
.uspp-notify[data-type="ERROR"] { border-color: var(--uspp-fg-danger); }
.uspp-notify-text { flex: 1; min-width: 0; }
.uspp-notify-title { font-weight: 600; }
.uspp-notify-body { color: var(--uspp-fg-secondary); font-size: 13px; margin-top: 2px; word-break: break-word; }`;

const STYLES_NEW = `.uspp-notify-stack { position: fixed; right: 16px; bottom: 16px; z-index: 2147483600; display: flex; flex-direction: column; gap: 8px; width: min(384px, calc(100vw - 32px)); pointer-events: none !important; }
.uspp-notify { --uspp-notify-accent: var(--uspp-accent); position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 8px; padding: 14px 16px 12px; border-radius: 16px; background: var(--uspp-surface-l2); color: var(--uspp-fg-primary); border: 1px solid var(--uspp-border-l2); box-shadow: 0 10px 32px rgb(0 0 0 / .32); font-size: 14px; line-height: 1.45; pointer-events: auto; animation: uspp-fade .12s ease-out; transition: border-color .15s, background .15s; }
.uspp-notify[data-clickable] { cursor: pointer; }
.uspp-notify[data-clickable]:hover { border-color: var(--uspp-ring); }
.uspp-notify[data-type="ERROR"] { --uspp-notify-accent: var(--uspp-fg-danger); border-color: var(--uspp-fg-danger); }
.uspp-notify[data-type="ERROR"][data-clickable]:hover { border-color: var(--uspp-fg-danger); }
.uspp-notify[data-type="WARNING"], .uspp-notify[data-type="WARN"] { --uspp-notify-accent: var(--uspp-fg-warning); border-color: color-mix(in srgb, var(--uspp-fg-warning) 70%, transparent); }
.uspp-notify[data-type="WARNING"][data-clickable]:hover, .uspp-notify[data-type="WARN"][data-clickable]:hover { border-color: var(--uspp-fg-warning); }
.uspp-notify-head { display: flex; align-items: center; gap: 10px; }
.uspp-notify-icon { flex: none; display: inline-flex; align-items: center; }
.uspp-notify[data-type="ERROR"] .uspp-notify-icon, .uspp-notify[data-type="WARNING"] .uspp-notify-icon, .uspp-notify[data-type="WARN"] .uspp-notify-icon { color: var(--uspp-notify-accent); }
.uspp-notify-title { flex: 1; min-width: 0; font-weight: 600; line-height: 1.35; }
.uspp-notify-close { width: 24px; height: 24px; flex: none; margin: -2px -4px -2px 0; border-radius: 9999px; }
.uspp-notify-body { color: var(--uspp-fg-secondary); font-size: 13px; line-height: 1.55; overflow-wrap: break-word; }
.uspp-notify-progress { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: var(--uspp-notify-accent); opacity: .7; transform-origin: left center; animation: uspp-countdown linear forwards; pointer-events: none; }
.uspp-notify[data-type="ERROR"] .uspp-notify-progress { opacity: .85; }
.uspp-notify[data-type="WARNING"] .uspp-notify-progress, .uspp-notify[data-type="WARN"] .uspp-notify-progress { opacity: .75; }
.uspp-notify[data-paused] .uspp-notify-progress { animation-play-state: paused; opacity: .35; }
@keyframes uspp-countdown { from { transform: scaleX(1); } to { transform: scaleX(0); } }
.uspp-update-head { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.uspp-update-dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; flex: none; box-shadow: 0 0 0 3px rgb(34 197 94 / .18); }
.uspp-update-ver { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 9999px; background: var(--uspp-surface-l3); color: var(--uspp-fg-primary); font: 600 11px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: .01em; }
.uspp-update-body { display: flex; flex-direction: column; gap: 10px; }
.uspp-update-summary { margin: 0; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.uspp-update-notes { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
.uspp-update-notes li { position: relative; padding-left: 12px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.uspp-update-notes li::before { content: ""; position: absolute; left: 0; top: 8px; width: 4px; height: 4px; border-radius: 50%; background: var(--uspp-fg-tertiary); }
.uspp-update-more { font-size: 12px; color: var(--uspp-fg-tertiary); }
.uspp-update-cta { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 9px; border-top: 1px solid var(--uspp-border-l1); font-size: 12px; }
.uspp-update-status { color: var(--uspp-fg-tertiary); }
.uspp-update-hint-paused { display: none; }
.uspp-notify[data-paused] .uspp-update-hint-idle { display: none; }
.uspp-notify[data-paused] .uspp-update-hint-paused { display: inline; }
.uspp-update-link { color: var(--uspp-accent); font-weight: 500; }
.uspp-inline-strong { font-weight: 600; color: var(--uspp-fg-primary); }
.uspp-inline-code { padding: 1px 5px; border-radius: 5px; background: var(--uspp-surface-l3); color: var(--uspp-fg-primary); font: 12px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.uspp-inline-code-nowrap { white-space: nowrap; }`;

const USPP_ROOT_CSS_OLD = `uspp-root { position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; }`;
const USPP_ROOT_CSS_NEW = `uspp-root { position: fixed; inset: 0; z-index: 2147483500; pointer-events: none; }`;

const CHANGELOG_CSS_OLD = `.uspp-changelog-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }`;
const CHANGELOG_CSS_NEW = `.uspp-changelog-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; line-height: 1.5; color: var(--uspp-fg-secondary); }`;

export function patchStylesCss(src) {
  if (!src.includes(LIGHT_TOKEN_OLD) || !src.includes(DARK_TOKEN_OLD)) {
    throw new Error("USPP core/ui/styles.css.js missing theme token anchors");
  }
  if (!src.includes(USPP_ROOT_CSS_OLD)) {
    throw new Error("USPP core/ui/styles.css.js missing uspp-root z-index anchor");
  }
  if (!src.includes(STYLES_OLD)) {
    throw new Error("USPP core/ui/styles.css.js missing notify styles anchor");
  }
  if (!src.includes(CHANGELOG_CSS_OLD)) {
    throw new Error("USPP core/ui/styles.css.js missing changelog styles anchor");
  }
  return src
    .replace(LIGHT_TOKEN_OLD, LIGHT_TOKEN_NEW)
    .replace(DARK_TOKEN_OLD, DARK_TOKEN_NEW)
    .replace(USPP_ROOT_CSS_OLD, USPP_ROOT_CSS_NEW)
    .replace(STYLES_OLD, STYLES_NEW)
    .replace(CHANGELOG_CSS_OLD, CHANGELOG_CSS_NEW);
}

const TOAST_JS_OLD = `.list{position:fixed;right:16px;bottom:16px;z-index:2147483647;`;
const TOAST_JS_NEW = `.list{position:fixed;right:16px;bottom:calc(16px + var(--ggpp-notify-stack-offset, 0px));z-index:2147483647;`;

export function patchToastJs(src) {
  if (!src.includes(TOAST_JS_OLD)) {
    throw new Error("USPP core/ui/toast.js missing fallback toast list anchor");
  }
  return src.replace(TOAST_JS_OLD, () => TOAST_JS_NEW);
}

export function applyUpdateUiPatches(usppDir) {
  const files = [
    [join(usppDir, "core/ui/notify.js"), patchNotifyJs],
    [join(usppDir, "core/ui/toast.js"), patchToastJs],
    [join(usppDir, "core/settings/index.js"), patchSettingsIndex],
    [join(usppDir, "core/settings/UpdatesTab.js"), patchUpdatesTab],
    [join(usppDir, "core/ui/styles.css.js"), patchStylesCss],
  ];
  for (const [file, fn] of files) {
    writeFileSync(file, fn(readFileSync(file, "utf8")));
  }
}
