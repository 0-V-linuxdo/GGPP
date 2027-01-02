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
      whatsNewTitle: "更新日誌",
      installedSubtitle: (v) => `目前安裝：v${v}`,
      installedBadge: "目前版本",
      allFilter: "全部",
      emptyCategory: "此分類下暫無更新記錄。",
      expandAll: "展開全部",
      collapseAll: "收起全部",
      detailsCount: (n) => (n > 1 ? `${n} 項要點` : "展開詳情"),
      hideDetails: "收起",
      categories: {
        new: "新增",
        improved: "改進",
        perf: "效能",
        fixed: "修復",
        removed: "移除",
      },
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
      whatsNewTitle: "更新日志",
      installedSubtitle: (v) => `当前安装：v${v}`,
      installedBadge: "当前版本",
      allFilter: "全部",
      emptyCategory: "该分类下暂无更新记录。",
      expandAll: "展开全部",
      collapseAll: "收起全部",
      detailsCount: (n) => (n > 1 ? `${n} 项要点` : "展开详情"),
      hideDetails: "收起",
      categories: {
        new: "新增",
        improved: "优化",
        perf: "性能",
        fixed: "修复",
        removed: "移除",
      },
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
    whatsNewTitle: "What's new",
    installedSubtitle: (v) => `Installed: v${v}`,
    installedBadge: "Installed",
    allFilter: "All",
    emptyCategory: "No entries in this category.",
    expandAll: "Expand all",
    collapseAll: "Collapse all",
    detailsCount: (n) => (n > 1 ? `${n} details` : "Details"),
    hideDetails: "Hide",
    categories: {
      new: "New",
      improved: "Improved",
      perf: "Perf",
      fixed: "Fixed",
      removed: "Removed",
    },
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

export const CHANGELOG_CATEGORIES = ["new", "improved", "perf", "fixed", "removed"];

function mapCategoryToken(rawToken) {
  const key = String(rawToken ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .trim();
  if (/^(?:new|added|add|feat|features?|new features?)$/.test(key)) return "new";
  if (/^(?:improved|improve|improvements?|changed|changes?|enhance|enhanced|enhancements?|polish|ui|ux|refactor)$/.test(key)) {
    return "improved";
  }
  if (/^(?:perf|performance|speed|optimizations?)$/.test(key)) return "perf";
  if (/^(?:fixed|fix|fixes|bug ?fixes?|hotfix|hotfixes)$/.test(key)) return "fixed";
  if (/^(?:removed|remove|deprecated|breaking|breaking changes?|security)$/.test(key)) return "removed";
  return null;
}

export function parseChangelogMarkdown(markdownText, maxEntries = 30) {
  const out = [];
  let cur = null;
  let sectionCat = null;
  const labelForCat = {
    new: "New",
    improved: "Improved",
    perf: "Perf",
    fixed: "Fixed",
    removed: "Removed",
  };
  for (const raw of String(markdownText ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^##\s+\[?v?([0-9][\w.+-]*)\]?\s*(?:[-–—(]\s*([^)]*?)\)?)?\s*$/.exec(line);
    if (m) {
      cur = { version: m[1], date: m[2] ? m[2].trim() || null : null, notes: [] };
      sectionCat = null;
      out.push(cur);
      continue;
    }
    const sub = /^###+\s+(.+?)\s*$/.exec(line);
    if (sub && cur) {
      sectionCat = mapCategoryToken(sub[1]);
      continue;
    }
    if (/^#/.test(line)) {
      cur = null;
      sectionCat = null;
      continue;
    }
    if (!cur || !line) continue;
    const indent = /^(\s*)/.exec(raw)?.[1]?.length ?? 0;
    const isBullet = /^[-*]\s+/.test(line);
    const body = line.replace(/^[-*]\s+/, "");
    if (indent >= 2 && isBullet && cur.notes.length > 0) {
      cur.notes.push("  - " + body);
    } else if (sectionCat && !/^\[[A-Za-z][A-Za-z -]{1,18}\]/.test(body)) {
      cur.notes.push(`[${labelForCat[sectionCat]}] ${body}`);
    } else {
      cur.notes.push(body);
    }
  }
  return out.slice(0, maxEntries);
}

export function classifyChangelogNote(rawNote) {
  const s = String(rawNote ?? "").trim();
  if (!s) return { category: "improved", text: "" };

  const bracket = /^\[([A-Za-z][A-Za-z -]{1,18})\]\s*:?\s+([\s\S]+)$/.exec(s);
  if (bracket) {
    const mapped = mapCategoryToken(bracket[1]);
    if (mapped) return { category: mapped, text: bracket[2].trim() };
  }

  const conventional = /^(feat|fix|perf|refactor|improve|improved|added|new|removed|deprecated|security)(?:\([^)\n]{1,32}\))?!?:\s+([\s\S]+)$/i.exec(s);
  if (conventional) {
    const mapped = mapCategoryToken(conventional[1]);
    if (mapped) return { category: mapped, text: conventional[2].trim() };
  }

  const boldLeadMatch = /^\*\*([^*]+(?:\*(?!\*)[^*]+)*)\*\*/.exec(s);
  const rawLead = boldLeadMatch ? boldLeadMatch[1] : s.split(/:\s|\.\s/)[0] || s.slice(0, 100);
  const cleanLead = rawLead.replace(/[`*_]/g, "").trim();

  if (/^(?:new\b|add(?:ed|s)?\b(?!\s+(?:automated|regression|unit)\b)|introduce[ds]?\b)/i.test(cleanLead)) {
    return { category: "new", text: s };
  }
  if (
    /^(?:cut\s+startup\b|reduce\s+startup\b|optimize[ds]?\b|speed\s+up\b|accelerate[ds]?\b|eliminate\s+(?:blink\s+|high-cost\s+)?:has\(|avoid\s+per-turn\b|remove\s+hot-path\s+reflows\b)/i.test(
      cleanLead,
    )
  ) {
    return { category: "perf", text: s };
  }
  if (/^(?:remove[ds]?\b(?!\s+(?:green|duplicate|hot-path)\b)|retire[ds]?\b|deprecate[ds]?\b|drop(?:ped|s)?\b)/i.test(cleanLead)) {
    return { category: "removed", text: s };
  }
  if (
    /^(?:fix(?:ed|es)?\b|prevent(?:ed|s)?\b|restore[ds]?\b|recover(?:ed|s)?\b|eliminate[ds]?\b|resolve[ds]?\b|guard(?:ed|s)?\b|block(?:ed|s)?\b|stop(?:ped|s)?\b|repair(?:ed|s)?\b|self-heal\b|preserve[ds]?\b|clear\s+staged\b|verify\s+rollback\b|guarantee\s+reliable\b|ignore\s+completed\b|ignore\s+cloned\b|suppress\s+native\b|protect\s+legacy\b|exclude\b)/i.test(
      cleanLead,
    ) ||
    /\b(?:bug|crash|regression|race\s+condition|dead\s+zone|split-brain|memory\s+leak|referenceerror|flicker(?:ing)?|ghost\s+queued?|misaligned|offset|drift|swallow(?:ed|ing)?|stall(?:ing)?|freeze)\b/i.test(
      cleanLead,
    )
  ) {
    return { category: "fixed", text: s };
  }
  return { category: "improved", text: s };
}

export function decomposeChangelogItem(rawText) {
  const s = String(rawText ?? "").trim();
  if (!s) return { title: null, scopes: [], body: "" };

  const leadRe =
    /^\*\*((?:``(?:(?!``)[^\n])+``|`(?:\\`|[^`\n])+`|\*(?!\*)|[^*\n])+)\*\*\s*(?::\s*([\s\S]*))?$/;
  const m = leadRe.exec(s);
  if (!m) {
    return { title: null, scopes: [], body: s };
  }

  let title = m[1].trim();
  const body = (m[2] ?? "").trim();
  let scopes = [];

  const scopeMatch = /\s*\(([^()]+)\)\s*$/.exec(title);
  if (scopeMatch) {
    const inner = scopeMatch[1].trim();
    const hasDisqualifier = /[:="'<>]|->|→|↔|\bvs\.?\b/i.test(inner);
    if (!hasDisqualifier) {
      const parts = inner
        .split(/\s*(?:,|&|\band\b)\s*/i)
        .map((p) => p.trim())
        .filter(Boolean);
      const parsedScopes = [];
      let allValid = parts.length > 0;
      for (const part of parts) {
        const wasCode = part.startsWith("`") && part.endsWith("`") && part.length >= 3;
        const clean = wasCode ? part.slice(1, -1).trim() : part;
        const isNumericUnit = /^\d+(?:\.\d+)?(?:ms|s|px|%|x|kb|mb|h|m|d)?$/i.test(clean);
        const isIssueRef = /^#\d+$/.test(clean);
        const validToken =
          clean.length > 0 &&
          clean.length <= 36 &&
          !isNumericUnit &&
          !isIssueRef &&
          /^[A-Za-z0-9_.+#/@ -]+$/.test(clean) &&
          (wasCode || /^[A-Z]/.test(clean));
        if (!validToken) {
          allValid = false;
          break;
        }
        parsedScopes.push(clean);
      }
      if (allValid && parsedScopes.length > 0) {
        scopes = parsedScopes;
        title = title.slice(0, scopeMatch.index).trim();
      }
    }
  }

  return { title: title || null, scopes, body };
}

export function splitChangelogDetailPoints(text) {
  const s = String(text ?? "").trim();
  if (!s) return [];

  const normalizePoint = (rawSeg) => {
    const c = String(rawSeg ?? "").replace(/^(?:and|plus)\s+/i, "").trim();
    if (!c) return "";
    const first = c[0];
    const cap = first >= "a" && first <= "z" ? first.toUpperCase() + c.slice(1) : c;
    return /[.!?`)]$/.test(cap) ? cap : `${cap}.`;
  };

  const semiParts = [];
  if (s.includes("; ")) {
    let depthParen = 0;
    let depthBracket = 0;
    let depthBrace = 0;
    let codeFenceLen = 0;
    let inQuotes = false;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === "`" && s[i - 1] !== "\\") {
        let run = 1;
        while (s[i + run] === "`") run++;
        if (codeFenceLen === 0) codeFenceLen = run;
        else if (run === codeFenceLen) codeFenceLen = 0;
        i += run - 1;
        continue;
      }
      if (codeFenceLen > 0) continue;
      if (ch === '"' && s[i - 1] !== "\\") {
        inQuotes = !inQuotes;
        continue;
      }
      if (inQuotes) continue;
      if (ch === "(") depthParen++;
      else if (ch === ")" && depthParen > 0) depthParen--;
      else if (ch === "[") depthBracket++;
      else if (ch === "]" && depthBracket > 0) depthBracket--;
      else if (ch === "{") depthBrace++;
      else if (ch === "}" && depthBrace > 0) depthBrace--;
      else if (
        ch === ";" &&
        depthParen === 0 &&
        depthBracket === 0 &&
        depthBrace === 0 &&
        s[i + 1] === " "
      ) {
        const seg = s.slice(start, i).trim();
        if (seg) semiParts.push(seg);
        start = i + 2;
        i++;
      }
    }
    const tail = s.slice(start).trim();
    if (tail) semiParts.push(tail);
  }
  const baseClauses = semiParts.length >= 2 ? semiParts : [s];

  const actionLeadRe =
    /^(?:(?:and|plus)\s+)?(?:add|align|allow|apply|attach|auto-(?:attach|clear|close|drain|hide|open|scroll|send|stop)|avoid|back\s+up|bind|block|bridge|broadcast|build|bypass|cache|cancel|capture|check|clamp|classify|clean|clear|close|collapse|collect|commit|compute|coordinate|create|debounce|decode|deduplicate|defer|delete|detect|disable|dismiss|dispatch|drop|eliminate|emit|enable|enforce|ensure|escape|evaluate|exclude|exempt|expand|expose|extend|extract|fall\s+back|filter|finalize|fix|flatten|flush|format|freeze|gate|generate|group|guard|handle|heal|hide|hold|hydrate|ignore|include|inject|inspect|install|intercept|introduce|isolate|keep|latch|limit|load|lock|map|mark|match|merge|migrate|mirror|mount|move|mute|navigate|normalize|notify|observe|offset|omit|open|optimize|organize|override|parse|patch|pause|persist|place|poll|populate|prefer|preserve|prevent|prioritize|probe|promote|protect|prune|publish|purge|queue|re-(?:attach|enable|evaluate|render|resolve|run|sync|verify)|read|rebuild|reconcile|record|recover|redirect|reduce|refine|refresh|register|reject|release|reload|remove|render|reopen|repair|replace|report|request|require|rerender|reset|resolve|respect|restore|restrict|retain|retry|return|reuse|revoke|route|run|sanitize|save|scan|schedule|scope|scroll|seal|seed|select|send|separate|serialize|set|shield|show|simplify|skip|sort|split|stabilize|stage|stamp|start|stash|stop|store|stream|strip|structure|style|suppress|survive|swap|switch|sync|synchronize|synthesize|target|tear\s+down|throttle|tighten|toggle|tombstone|track|translate|trigger|trim|truncate|unblock|unify|unlock|unmount|unwrap|update|upgrade|use|validate|verify|wait|walk|watch|widen|wrap|write)\b/i;

  const finalPoints = [];
  for (const clause of baseClauses) {
    if (clause.length < 135 || !clause.includes(", ")) {
      const n = normalizePoint(clause);
      if (n) finalPoints.push(n);
      continue;
    }
    let depthParen = 0;
    let depthBracket = 0;
    let depthBrace = 0;
    let codeFenceLen = 0;
    let inQuotes = false;
    let segStart = 0;
    const subParts = [];
    for (let i = 0; i < clause.length; i++) {
      const ch = clause[i];
      if (ch === "`" && clause[i - 1] !== "\\") {
        let run = 1;
        while (clause[i + run] === "`") run++;
        if (codeFenceLen === 0) codeFenceLen = run;
        else if (run === codeFenceLen) codeFenceLen = 0;
        i += run - 1;
        continue;
      }
      if (codeFenceLen > 0) continue;
      if (ch === '"' && clause[i - 1] !== "\\") {
        inQuotes = !inQuotes;
        continue;
      }
      if (inQuotes) continue;
      if (ch === "(") depthParen++;
      else if (ch === ")" && depthParen > 0) depthParen--;
      else if (ch === "[") depthBracket++;
      else if (ch === "]" && depthBracket > 0) depthBracket--;
      else if (ch === "{") depthBrace++;
      else if (ch === "}" && depthBrace > 0) depthBrace--;
      else if (
        ch === "," &&
        depthParen === 0 &&
        depthBracket === 0 &&
        depthBrace === 0 &&
        clause[i + 1] === " "
      ) {
        const leftLen = i - segStart;
        const rest = clause.slice(i + 2).trimStart();
        if (leftLen >= 34 && rest.length >= 28 && actionLeadRe.test(rest)) {
          const leftSeg = clause.slice(segStart, i).trim();
          if (leftSeg) subParts.push(leftSeg);
          segStart = clause.length - rest.length;
          i = segStart - 1;
        }
      }
    }
    const tailSeg = clause.slice(segStart).trim();
    if (tailSeg) subParts.push(tailSeg);
    const chosen = subParts.length >= 2 ? subParts : [clause];
    for (const sp of chosen) {
      const n = normalizePoint(sp);
      if (n) finalPoints.push(n);
    }
  }

  return finalPoints.length >= 2 ? finalPoints : [];
}

function splitTopLevelSemicolonClauses(text) {
  return splitChangelogDetailPoints(text);
}

export function structureChangelogNotes(notes) {
  const items = [];
  let lastTop = null;
  for (const raw of Array.isArray(notes) ? notes : []) {
    const str = String(raw ?? "");
    if (!str.trim()) continue;
    if (/^\s{2,}[-*]\s+/.test(str) && lastTop) {
      const childBody = str.replace(/^\s+[-*]\s+/, "").trim();
      const parsedChild = classifyChangelogNote(childBody);
      const childText = parsedChild.text.replace(/:\s*$/, "");
      const childParts = decomposeChangelogItem(childText);
      lastTop.children.push({
        text: childText,
        title: childParts.title,
        scopes: childParts.scopes,
        body: childParts.body,
      });
      if (lastTop.umbrellaOnly) {
        lastTop.text = lastTop.text.replace(/:\s*$/, "");
      }
      continue;
    }
    const trimmed = str.replace(/^[-*]\s+/, "").trim();
    const parsed = classifyChangelogNote(trimmed);
    const umbrellaOnly = /:\s*$/.test(parsed.text);
    const cleanedText = umbrellaOnly ? parsed.text.replace(/:\s*$/, "") : parsed.text;
    const parts = decomposeChangelogItem(cleanedText);
    lastTop = {
      category: parsed.category,
      text: cleanedText,
      title: parts.title,
      scopes: parts.scopes,
      body: parts.body,
      clauses: splitTopLevelSemicolonClauses(parts.body),
      umbrellaOnly,
      children: [],
    };
    items.push(lastTop);
  }
  return items;
}

export function groupChangelogNotes(notes) {
  const items = structureChangelogNotes(notes);
  const byCat = new Map();
  for (const cat of CHANGELOG_CATEGORIES) byCat.set(cat, []);
  for (const item of items) {
    const bucket = byCat.get(item.category) || byCat.get("improved");
    bucket.push(item);
  }
  const groups = [];
  for (const cat of CHANGELOG_CATEGORIES) {
    const list = byCat.get(cat);
    if (list && list.length > 0) groups.push({ category: cat, items: list });
  }
  return groups;
}

export function flattenChangelogToastItems(entries) {
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    for (const item of structureChangelogNotes(e?.notes)) {
      if (item.umbrellaOnly && item.children.length > 0) {
        for (const child of item.children) {
          out.push({
            category: item.category,
            text: child.text,
            title: child.title,
            scopes: child.scopes,
            body: child.body,
          });
        }
      } else {
        out.push({
          category: item.category,
          text: item.text,
          title: item.title,
          scopes: item.scopes,
          body: item.body,
        });
      }
    }
  }
  return out;
}

const CHANGELOG_CATEGORY_HELPER = [
  `const CHANGELOG_CATEGORIES = ${JSON.stringify(CHANGELOG_CATEGORIES)};`,
  mapCategoryToken.toString(),
  classifyChangelogNote.toString().replace(/^export\s+/, ""),
  decomposeChangelogItem.toString().replace(/^export\s+/, ""),
  splitChangelogDetailPoints.toString().replace(/^export\s+/, ""),
  splitTopLevelSemicolonClauses.toString(),
  structureChangelogNotes.toString().replace(/^export\s+/, ""),
  groupChangelogNotes.toString().replace(/^export\s+/, ""),
  flattenChangelogToastItems.toString().replace(/^export\s+/, ""),
].join("\n\n");

const INLINE_MD_HELPER = [
  normalizeInlineCodeContent.toString(),
  sanitizeChangelogNoteForLocale.toString().replace(/^export\s+/, ""),
  renderInlineCodeSegments.toString(),
  renderInlineMd.toString(),
].join("\n\n");

const UPDATE_I18N_HELPER = getUpdateUiStrings.toString().replace(/^export\s+/, "");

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
    const requireFocusToCommit = Boolean(opts.requireFocusToCommit);
    const isDocHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
    const isDocUnfocused = () =>
        requireFocusToCommit &&
        typeof document !== "undefined" &&
        typeof document.hasFocus === "function" &&
        !document.hasFocus();
    const n = { id: ++seq, at: Date.now(), type: String(opts.type || "INFO").toUpperCase(), title: opts.title ?? SCRIPT_NAME, body: opts.body ?? "", icon: opts.icon, onClick: opts.onClick, onMounted: opts.onMounted, mountedCalled: false, domMounted: false, mountEl: null, mountTimer: null, mountRetries: 0, plugin: opts.plugin, duration, remaining: duration, startedAt: 0, timer: null, paused: false, hoverPaused: false, visHandler: null, focusHandler: null };
    const isMountVisuallyRendered = () => {
        const el = n.mountEl;
        if (!el || el.isConnected === false) return false;
        try {
            if (typeof getComputedStyle === "function") {
                const cs = getComputedStyle(el);
                if (cs.display === "none" || cs.visibility === "hidden") return false;
                const rootNode = typeof el.getRootNode === "function" ? el.getRootNode() : null;
                const shadowHost = rootNode && rootNode.host ? rootNode.host : null;
                if (shadowHost) {
                    if (shadowHost.isConnected === false) return false;
                    const hs = getComputedStyle(shadowHost);
                    if (hs.display === "none" || hs.visibility === "hidden") return false;
                }
            }
            if (
                typeof el.getBoundingClientRect === "function" &&
                typeof window !== "undefined" &&
                Number(window.innerWidth) > 0 &&
                Number(window.innerHeight) > 0
            ) {
                const rect = el.getBoundingClientRect();
                if (!(rect.width > 0 && rect.height > 0)) return false;
            }
        } catch { /* ignore */ }
        return true;
    };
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
        if (n.focusHandler && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
            try {
                window.removeEventListener("focus", n.focusHandler);
                window.removeEventListener("blur", n.focusHandler);
                window.removeEventListener("pointerdown", n.focusHandler, true);
                window.removeEventListener("keydown", n.focusHandler, true);
            } catch { /* ignore */ }
            n.focusHandler = null;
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
        if (n.mountedCalled || !n.domMounted || n.mountTimer || isDocHidden() || isDocUnfocused() || !shown.includes(n)) return;
        const commitDelay = duration > 0 ? Math.min(600, Math.max(50, Math.floor(duration / 4))) : 600;
        n.mountTimer = setTimeout(() => {
            n.mountTimer = null;
            if (!shown.includes(n) || isDocHidden() || isDocUnfocused()) return;
            if (!isMountVisuallyRendered()) {
                ensureRoot({ interactive: true });
                if (n.mountRetries < 40) {
                    n.mountRetries++;
                    scheduleMountCommit();
                }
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
        if (duration <= 0 || n.timer || n.paused || !n.domMounted || isDocHidden() || isDocUnfocused()) return;
        if (n.remaining <= 0) { close(); return; }
        n.startedAt = Date.now();
        n.timer = setTimeout(close, n.remaining);
    };
    const pauseTimerInternal = () => {
        if (isDocHidden() || isDocUnfocused()) clearMountTimer();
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
        if (n.hoverPaused || isDocHidden() || isDocUnfocused()) {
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
        if (requireFocusToCommit && !n.mountedCalled && isMountVisuallyRendered()) commitMounted();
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
        if (isDocHidden() || isDocUnfocused()) n.paused = true;
    }
    if (requireFocusToCommit && typeof window !== "undefined" && typeof window.addEventListener === "function") {
        n.focusHandler = () => syncTimerState();
        window.addEventListener("focus", n.focusHandler, { passive: true });
        window.addEventListener("blur", n.focusHandler, { passive: true });
        window.addEventListener("pointerdown", n.focusHandler, { capture: true, passive: true });
        window.addEventListener("keydown", n.focusHandler, { capture: true, passive: true });
    }
    history.unshift(n);
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
    shown = [n, ...shown].slice(0, MAX_SHOWN);
    ensureRoot({ interactive: true });
    emit();
    setTimeout(() => { if (shown.includes(n) && !n.domMounted) { ensureRoot({ interactive: true }); emit(); } }, 32);
    setTimeout(() => { if (shown.includes(n) && !n.domMounted) { ensureRoot({ interactive: true }); emit(); } }, 180);
    setTimeout(() => { if (shown.includes(n)) { ensureRoot({ interactive: true }); if (!n.domMounted) emit(); } }, 450);
    setTimeout(() => { if (shown.includes(n)) { ensureRoot({ interactive: true }); if (!n.domMounted) emit(); } }, 1500);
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
export const UPDATE_STATE_GM_KEY = "ggpp:updateState:v2";

function isValidVersionToken(v) {
  return typeof v === "string" && /^\d+\.\d+/.test(v.trim().replace(/^v/i, ""));
}

function normalizeVersionToken(v) {
  return isValidVersionToken(v) ? v.trim().replace(/^v/i, "") : null;
}

export function isEligibleUpdateToastLocation(loc, isTopFrame = true) {
  if (!isTopFrame) return false;
  const pathname = String(loc?.pathname ?? "").trim() || "/";
  if (/^\/(?:_|auth|signin|ServiceLogin)(?:\/|$)/i.test(pathname)) return false;
  if (/\.(?:txt|xml|json|js|mjs|css|map|ico|png|jpg|jpeg|gif|svg|webp|woff2?)$/i.test(pathname)) return false;
  const stripped = pathname.replace(/^\/u\/\d+(?=\/|$)/, "") || "/";
  return (
    stripped === "/" ||
    /^\/(?:app|gem|gems|chat|mystuff|share|scheduled|saved-info|extensions|apps)(?:\/|$)/i.test(stripped)
  );
}

function parseDedicatedGmUpdateState(raw) {
  if (!raw) return null;
  try {
    const obj = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!obj || typeof obj !== "object") return null;
    return {
      lastSeenVersion: normalizeVersionToken(obj.lastSeenVersion),
      shownVersion: normalizeVersionToken(obj.shownVersion),
      pendingFrom: normalizeVersionToken(obj.pendingFrom),
      updatedAt: typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

export function resolvePendingUpdateWithEnv(env) {
  const {
    version,
    plainSettings,
    settingsProxy,
    storage,
    gmGet,
    gmSet,
    bootAt,
    now = Date.now(),
    changelog,
    compareVersions: cmp,
    noteRunningVersion: noteVer,
  } = env;
  const current = normalizeVersionToken(String(version ?? ""));
  if (!current) return null;

  const readDedicated = () => {
    try {
      return typeof gmGet === "function" ? parseDedicatedGmUpdateState(gmGet(UPDATE_STATE_GM_KEY)) : null;
    } catch {
      return null;
    }
  };
  const writeDedicated = (nextState) => {
    try {
      if (typeof gmSet === "function") {
        gmSet(UPDATE_STATE_GM_KEY, {
          lastSeenVersion: nextState.lastSeenVersion ?? current,
          shownVersion: nextState.shownVersion ?? null,
          pendingFrom: nextState.pendingFrom ?? null,
          updatedAt: typeof nextState.updatedAt === "number" ? nextState.updatedAt : now,
        });
      }
    } catch {
      /* ignore */
    }
  };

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

  const ded = readDedicated();
  // Stale in-memory older tab waking up AFTER a newer version already booted in another tab:
  // never treat as a downgrade and never clobber dedicated GM or localStorage update state.
  if (
    ded?.lastSeenVersion &&
    cmp(ded.lastSeenVersion, current) > 0 &&
    typeof bootAt === "number" &&
    ded.updatedAt > bootAt
  ) {
    return null;
  }

  const plainSys = plainSettings?.plugins?.Settings ?? null;
  const plainPrev = normalizeVersionToken(plainSys?.lastVersion);
  const dedPrev = ded?.lastSeenVersion ?? null;
  const dedShown = ded?.shownVersion ?? null;
  const dedBase = ded?.pendingFrom ?? null;
  const rawSysShown = normalizeVersionToken(plainSys?.updateToastShown);
  const rawSysBase = normalizeVersionToken(plainSys?.updateToastFrom);

  let gmShown = dedShown ?? rawSysShown;
  if (dedShown && rawSysShown && cmp(rawSysShown, dedShown) > 0 && (!dedBase || cmp(rawSysShown, dedBase) > 0)) {
    gmShown = rawSysShown;
  }
  let gmBase = dedBase ?? rawSysBase;
  if (dedBase && rawSysBase && cmp(dedBase, rawSysBase) > 0) {
    gmBase = rawSysBase;
  }
  let lsShown = normalizeVersionToken(lsGet(UPDATE_SHOWN_KEY));
  let lsBase = normalizeVersionToken(lsGet(UPDATE_BASE_KEY));

  // 1. Downgrade / rollback normalization: clamp any higher `updateToastShown` down to `current`
  // and clear stale `>= current` pending bases so later upgrades are never swallowed.
  const gmDowngraded = Boolean(
    (dedPrev && cmp(dedPrev, current) > 0) || (!dedPrev && plainPrev && cmp(plainPrev, current) > 0),
  );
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
    writeDedicated({ lastSeenVersion: current, shownVersion: current, pendingFrom: null, updatedAt: now });
    lsSet(UPDATE_SHOWN_KEY, current);
    lsDel(UPDATE_BASE_KEY);
    noteVer();
    return null;
  }

  // 2. Authoritative GM upgrade detection: when dedicated GM or Settings `lastVersion < current`,
  // the userscript manager itself upgraded. Shared page `localStorage` (`ggpp:updateToastShown`)
  // or stale-tab `Settings` partition flushes must never suppress the update toast.
  const gmUpgraded = Boolean(
    (dedPrev && cmp(current, dedPrev) > 0) || (plainPrev && cmp(current, plainPrev) > 0),
  );
  const hasGmHistory = Boolean(dedPrev || plainPrev || gmShown || gmBase);

  if (!gmUpgraded) {
    if (gmShown === current && !dedBase) {
      if (gmBase) {
        const sys = ensureSys();
        if (sys && "updateToastFrom" in sys) delete sys.updateToastFrom;
      }
      writeDedicated({ lastSeenVersion: current, shownVersion: current, pendingFrom: null, updatedAt: now });
      lsSet(UPDATE_SHOWN_KEY, current);
      lsDel(UPDATE_BASE_KEY);
      noteVer();
      return null;
    }
    if (
      !gmShown &&
      !gmBase &&
      !lsBase &&
      lsShown === current &&
      (!hasGmHistory || (dedPrev ?? plainPrev) === current)
    ) {
      if ((dedPrev ?? plainPrev) === current) {
        const sys = ensureSys();
        if (sys) sys.updateToastShown = current;
        writeDedicated({ lastSeenVersion: current, shownVersion: current, pendingFrom: null, updatedAt: now });
      }
      lsDel(UPDATE_BASE_KEY);
      noteVer();
      return null;
    }
  }

  // 3. Resolve oldest unacknowledged base `< current`, preferring dedicated GM & GM-backed `gmShown`/`gmBase`.
  const effectiveShown = gmShown ?? lsShown;
  const effectiveBase = gmBase ?? (lsBase && (!gmShown || cmp(lsBase, gmShown) >= 0) ? lsBase : null);
  const candidates = [dedPrev, plainPrev, effectiveBase, effectiveShown]
    .filter((v) => v && cmp(current, v) > 0)
    .sort(cmp);

  if (!candidates.length) {
    const direct = noteVer();
    if (!direct) {
      const sys = ensureSys();
      if (sys && !gmShown) sys.updateToastShown = current;
      writeDedicated({ lastSeenVersion: current, shownVersion: current, pendingFrom: null, updatedAt: now });
      lsSet(UPDATE_SHOWN_KEY, current);
      lsDel(UPDATE_BASE_KEY);
      return null;
    }
    const fromVer = String(direct.from);
    const sys = ensureSys();
    if (sys) sys.updateToastFrom = fromVer;
    writeDedicated({
      lastSeenVersion: current,
      shownVersion: gmShown && cmp(current, gmShown) > 0 ? gmShown : fromVer,
      pendingFrom: fromVer,
      updatedAt: now,
    });
    if (lsShown === current) lsSet(UPDATE_SHOWN_KEY, fromVer);
    lsSet(UPDATE_BASE_KEY, fromVer);
    return direct;
  }

  const baseFrom = candidates[0];
  const sys = ensureSys();
  if (sys) sys.updateToastFrom = baseFrom;
  writeDedicated({
    lastSeenVersion: current,
    shownVersion: gmShown && cmp(current, gmShown) > 0 ? gmShown : baseFrom,
    pendingFrom: baseFrom,
    updatedAt: now,
  });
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
  const { plainSettings, settingsProxy, storage, gmGet, gmSet, compareVersions: cmp, now = Date.now() } = env;
  try {
    if (typeof gmSet === "function") {
      const prevDed = typeof gmGet === "function" ? parseDedicatedGmUpdateState(gmGet(UPDATE_STATE_GM_KEY)) : null;
      const keepNewerSeen =
        prevDed?.lastSeenVersion && typeof cmp === "function" && cmp(prevDed.lastSeenVersion, v) > 0
          ? prevDed.lastSeenVersion
          : v;
      const keepNewerShown =
        prevDed?.shownVersion && typeof cmp === "function" && cmp(prevDed.shownVersion, v) > 0
          ? prevDed.shownVersion
          : v;
      gmSet(UPDATE_STATE_GM_KEY, {
        lastSeenVersion: keepNewerSeen,
        shownVersion: keepNewerShown,
        pendingFrom:
          prevDed?.pendingFrom && typeof cmp === "function" && cmp(prevDed.pendingFrom, v) >= 0
            ? prevDed.pendingFrom
            : null,
        updatedAt: now,
      });
    }
  } catch {
    /* ignore */
  }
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
  `const UPDATE_STATE_GM_KEY = ${JSON.stringify(UPDATE_STATE_GM_KEY)};`,
  isValidVersionToken.toString(),
  normalizeVersionToken.toString(),
  isEligibleUpdateToastLocation.toString().replace(/^export\s+/, ""),
  parseDedicatedGmUpdateState.toString(),
  resolvePendingUpdateWithEnv.toString().replace(/^export\s+/, ""),
  markUpdateToastShownWithEnv.toString().replace(/^export\s+/, ""),
].join("\n\n");

const SETTINGS_AFTER_START_NEW = `${INLINE_MD_HELPER}

${UPDATE_I18N_HELPER}

${CHANGELOG_CATEGORY_HELPER}

${UPDATE_VERSION_STATE_HELPER}

const GGPP_BRAND_PATH_STR = ${JSON.stringify(
  "M58.6819 29.4195C53.6116 27.2369 49.1753 24.2426 45.3711 20.4403C41.5688 16.638 38.5745 12.1998 36.3919 7.12951C35.554 5.18629 34.8807 3.18883 34.3645 1.14087C34.1962 0.471311 33.5958 0 32.9057 0C32.2156 0 31.6152 0.471311 31.4469 1.14087C30.9307 3.18883 30.2574 5.18442 29.4195 7.12951C27.2369 12.1998 24.2426 16.638 20.4403 20.4403C16.638 24.2426 12.1998 27.2369 7.12951 29.4195C5.18629 30.2574 3.18883 30.9307 1.14087 31.4469C0.471311 31.6152 0 32.2156 0 32.9057C0 33.5958 0.471311 34.1962 1.14087 34.3645C3.18883 34.8807 5.18442 35.554 7.12951 36.3919C12.1998 38.5745 16.6361 41.5688 20.4403 45.3711C24.2444 49.1734 27.2369 53.6116 29.4195 58.6819C30.2574 60.6251 30.9307 62.6226 31.4469 64.6705C31.6152 65.3401 32.2156 65.8114 32.9057 65.8114C33.5958 65.8114 34.1962 65.3401 34.3645 64.6705C34.8807 62.6226 35.554 60.627 36.3919 58.6819C38.5745 53.6116 41.5688 49.1753 45.3711 45.3711C49.1734 41.5688 53.6116 38.5745 58.6819 36.3919C60.6251 35.554 62.6226 34.8807 64.6705 34.3645C65.3401 34.1962 65.8114 33.5958 65.8114 32.9057C65.8114 32.2156 65.3401 31.6152 64.6705 31.4469C62.6226 30.9307 60.627 30.2574 58.6819 29.4195Z M21.200,26.300 H26.000 V30.500 H30.200 V35.300 H26.000 V39.500 H21.200 V35.300 H17.000 V30.500 H21.200 Z M39.800,26.300 H44.600 V30.500 H48.800 V35.300 H44.600 V39.500 H39.800 V35.300 H35.600 V30.500 H39.800 Z",
)};

let updateBrandGradSeq = 0;
function renderUpdateBrandIcon() {
    const gradId = "uspp-update-spark-grad-" + (++updateBrandGradSeq);
    return h("svg", {
        className: "uspp-update-brand",
        width: 18,
        height: 18,
        viewBox: "0 0 66 66",
        fill: "none",
        "aria-hidden": "true",
    },
    h("defs", null,
        h("linearGradient", { id: gradId, x1: "18.45", y1: "43.42", x2: "52.15", y2: "15.00", gradientUnits: "userSpaceOnUse" },
            h("stop", { stopColor: "#4893FC" }),
            h("stop", { offset: "0.27", stopColor: "#4893FC" }),
            h("stop", { offset: "0.777", stopColor: "#969DFF" }),
            h("stop", { offset: "1", stopColor: "#BD99FE" }))),
    h("path", { fill: \`url(#\${gradId})\`, fillRule: "evenodd", d: GGPP_BRAND_PATH_STR }));
}

function renderToastRow(item, key, t, showSummary) {
    const label = (t.categories && t.categories[item.category]) || item.category;
    const headline = item.title || item.body || item.text;
    const summary = showSummary && item.title && item.body ? item.body : "";
    return [
        h("span", {
            key: \`b-\${key}\`,
            className: "uspp-changelog-badge uspp-changelog-badge-toast",
            "data-cat": item.category,
            "data-with-desc": summary ? "1" : undefined,
        }, label),
        h("div", { key: \`c-\${key}\`, className: "uspp-update-item-col" },
            h("div", { className: "uspp-update-item-title" }, renderInlineMd(headline)),
            summary && h("div", { className: "uspp-update-item-desc" }, renderInlineMd(summary))),
    ];
}

function buildUpdateBody(changed, t) {
    const items = flattenChangelogToastItems(changed.entries);
    if (!items.length) return t.updatedFrom(changed.from);
    const shown = items.slice(0, 3);
    const rest = items.length - shown.length;
    const showSummary = shown.length === 1;
    return h("div", { className: "uspp-update-body" },
        h("div", { className: "uspp-update-list" },
            shown.flatMap((item, i) => renderToastRow(item, i, t, showSummary)),
            rest > 0 && h("div", { className: "uspp-update-more" }, t.moreChanges(rest))),
        h("div", { className: "uspp-update-cta" },
            h("span", { className: "uspp-update-status" },
                h("span", { className: "uspp-update-hint-idle" }, t.idleHint),
                h("span", { className: "uspp-update-hint-paused" }, t.pausedHint)),
            h("span", { className: "uspp-update-link" }, t.viewDetails)));
}

const UPDATE_BOOT_AT = Date.now();
let afterStartRan = false;
let autoCheckRan = false;
let waitingForVisibleUpdateToast = false;
let waitingForEligibleRouteToast = false;

function getSafeLocalStorage() {
    try {
        return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
        return null;
    }
}

function isTopUpdateFrame() {
    try {
        return typeof window === "undefined" || window.self === window.top;
    } catch {
        return false;
    }
}

function readGmUpdateValue(key) {
    try {
        if (!GM?.get) return null;
        const val = GM.get(key, null);
        if (val && typeof val.then === "function") return null;
        return val ?? null;
    } catch {
        return null;
    }
}

function writeGmUpdateValue(key, value) {
    try {
        if (GM?.set) {
            const p = GM.set(key, value);
            if (p && typeof p.catch === "function") p.catch(() => {});
        }
    } catch {
        /* ignore */
    }
}

function resolvePendingUpdateInfo() {
    return resolvePendingUpdateWithEnv({
        version: VERSION,
        plainSettings: PlainSettings,
        settingsProxy: Settings,
        storage: getSafeLocalStorage(),
        gmGet: readGmUpdateValue,
        gmSet: writeGmUpdateValue,
        bootAt: UPDATE_BOOT_AT,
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
        gmGet: readGmUpdateValue,
        gmSet: writeGmUpdateValue,
        compareVersions,
    });
}

function runForegroundUpdateToast() {
    if (afterStartRan) return;
    if (!isEligibleUpdateToastLocation(typeof location !== "undefined" ? location : null, isTopUpdateFrame())) {
        if (!waitingForEligibleRouteToast && typeof window !== "undefined" && typeof window.addEventListener === "function") {
            waitingForEligibleRouteToast = true;
            let pollCount = 0;
            let pollTimer = null;
            const cleanupRouteWait = () => {
                waitingForEligibleRouteToast = false;
                if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
                try {
                    window.removeEventListener("popstate", checkRouteReady);
                    window.removeEventListener("hashchange", checkRouteReady);
                } catch { /* ignore */ }
            };
            const checkRouteReady = () => {
                if (afterStartRan) { cleanupRouteWait(); return; }
                if (isEligibleUpdateToastLocation(typeof location !== "undefined" ? location : null, isTopUpdateFrame())) {
                    cleanupRouteWait();
                    runForegroundUpdateToast();
                } else if (++pollCount >= 60) {
                    cleanupRouteWait();
                }
            };
            window.addEventListener("popstate", checkRouteReady, { passive: true });
            window.addEventListener("hashchange", checkRouteReady, { passive: true });
            pollTimer = setInterval(checkRouteReady, 1000);
        }
        return;
    }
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
                renderUpdateBrandIcon(),
                h("span", null, t.updatedTitle(SCRIPT_NAME)),
                h("span", { className: "uspp-update-ver" }, verLabel)),
            body: buildUpdateBody(changed, t),
            type: "success", duration: 12000,
            requireFocusToCommit: true,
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

const UPDATES_REACT_IMPORT_OLD = `import { h, useSubscription } from "../ui/react.js";`;
const UPDATES_REACT_IMPORT_NEW = `import { h, useState, useSubscription } from "../ui/react.js";`;

const UPDATES_TAB_OLD = `export function ChangelogList({ entries = CHANGELOG, current = VERSION }) {
    if (!entries.length) return h("div", { className: "uspp-empty" }, "No changelog in this build.");
    return h("div", { className: "uspp-changelog" }, entries.map(e => h("div", { key: e.version, className: "uspp-section", "data-uspp-changelog-version": e.version },
        h("div", { className: "uspp-row-title" }, \`v\${e.version}\`, e.date && h("span", { className: "uspp-muted uspp-small" }, \` · \${e.date}\`),
            compareVersions(e.version, current) === 0 && h("span", { className: "uspp-muted uspp-small" }, " · installed")),
        e.notes.length > 0 && h("ul", { className: "uspp-changelog-notes" }, e.notes.map((n, i) => h("li", { key: i }, n))))));
}

/** 更新日志弹窗:entries 缺省为全部 */
export function openChangelog({ entries = CHANGELOG, title = "What's new" } = {}) {
    const key = "uspp-changelog";
    openModal(() => h(ModalCard, { title, subtitle: \`Installed: v\${VERSION}\`, width: 560, onClose: () => closeModal(key) }, h(ChangelogList, { entries })), { modalKey: key });
    return key;
}`;

const UPDATES_TAB_NEW = `const MAX_VISIBLE_SCOPES = 3;

function renderScopeMeta(scopes) {
    if (!Array.isArray(scopes) || !scopes.length) return null;
    const visible = scopes.slice(0, MAX_VISIBLE_SCOPES);
    const overflow = scopes.length - visible.length;
    return h("span", { className: "uspp-changelog-scopes" },
        visible.map((sc, i) => h("span", { key: i, className: "uspp-changelog-scope" }, sc)),
        overflow > 0 && h("span", { key: "more", className: "uspp-changelog-scope uspp-changelog-scope-more" }, \`+\${overflow}\`));
}

function renderChevronIcon() {
    return h("svg", {
        className: "uspp-changelog-chevron",
        viewBox: "0 0 16 16",
        width: "13",
        height: "13",
        fill: "none",
        "aria-hidden": "true",
    }, h("path", {
        d: "M4.5 6.25L8 9.75L11.5 6.25",
        stroke: "currentColor",
        "stroke-width": "1.6",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
    }));
}

function renderSubItemRow(sub, key) {
    return h("li", { key, className: "uspp-changelog-subitem" },
        sub.title
            ? [
                h("span", { key: "lead", className: "uspp-changelog-subitem-title" }, renderInlineMd(sub.title)),
                sub.body ? h("span", { key: "sep", className: "uspp-changelog-subitem-sep" }, " — ") : null,
                sub.body ? h("span", { key: "body", className: "uspp-changelog-subitem-body" }, renderInlineMd(sub.body)) : null,
            ]
            : h("span", { className: "uspp-changelog-subitem-body" }, renderInlineMd(sub.body || sub.text)));
}

function resolveChangelogItemModel(item) {
    const hasSubChildren = Array.isArray(item.children) && item.children.length > 0;
    const clauses = Array.isArray(item.clauses) ? item.clauses : [];
    if (item.title) {
        const useClauseBullets = !hasSubChildren && clauses.length >= 2;
        const detailCount = hasSubChildren
            ? item.children.length
            : useClauseBullets
                ? clauses.length
                : (item.body ? 1 : 0);
        return {
            headline: item.title,
            hasDetails: detailCount > 0,
            detailCount,
            hasSubChildren,
            clauseBullets: useClauseBullets ? clauses : (item.body && !hasSubChildren ? [item.body] : []),
        };
    }
    if (hasSubChildren) {
        return {
            headline: item.text,
            hasDetails: true,
            detailCount: item.children.length,
            hasSubChildren: true,
            clauseBullets: [],
        };
    }
    if (clauses.length >= 2) {
        return {
            headline: clauses[0],
            hasDetails: true,
            detailCount: clauses.length - 1,
            hasSubChildren: false,
            clauseBullets: clauses.slice(1),
        };
    }
    return {
        headline: item.body || item.text,
        hasDetails: false,
        detailCount: 0,
        hasSubChildren: false,
        clauseBullets: [],
    };
}

function renderChangelogItemRow(item, key, cat, t, expanded, onToggle) {
    const model = resolveChangelogItemModel(item);
    const catLabel = (t.categories && t.categories[cat]) || cat;
    const detailsCountLabel = typeof t.detailsCount === "function" ? t.detailsCount(model.detailCount) : "Details";
    const toggleLabel = expanded ? (t.hideDetails || "Hide") : detailsCountLabel;

    const headerInner = [
        h("div", { key: "meta", className: "uspp-changelog-item-meta" },
            h("span", { className: "uspp-changelog-badge", "data-cat": cat }, catLabel),
            renderScopeMeta(item.scopes),
            model.hasDetails && h("span", { className: "uspp-changelog-item-toggle" },
                h("span", { className: "uspp-changelog-item-toggle-text" }, toggleLabel),
                renderChevronIcon())),
        model.headline && h("div", { key: "title", className: "uspp-changelog-item-title" }, renderInlineMd(model.headline)),
    ];

    return h("article", {
        key,
        className: "uspp-changelog-item",
        "data-cat": cat,
        "data-collapsible": model.hasDetails ? "1" : undefined,
        "data-expanded": model.hasDetails ? (expanded ? "true" : "false") : undefined,
    },
        model.hasDetails
            ? h("button", {
                type: "button",
                className: "uspp-changelog-item-trigger",
                "aria-expanded": expanded ? "true" : "false",
                onClick: onToggle,
            }, headerInner)
            : h("div", { className: "uspp-changelog-item-static" }, headerInner),
        model.hasDetails && expanded && h("div", { className: "uspp-changelog-details" },
            h("ul", { className: "uspp-changelog-subitems" },
                model.hasSubChildren
                    ? item.children.map((sub, sIdx) => renderSubItemRow(sub, sIdx))
                    : model.clauseBullets.map((clause, cIdx) => renderSubItemRow({ text: clause, title: null, scopes: [], body: clause }, cIdx)))));
}

export function ChangelogList({ entries = CHANGELOG, current = VERSION }) {
    const [activeCat, setActiveCat] = useState("all");
    const [expandedMap, setExpandedMap] = useState({});
    const t = getUpdateUiStrings();
    if (!entries.length) return h("div", { className: "uspp-empty" }, "No changelog in this build.");

    const parsedEntries = entries.map(e => ({ ...e, groups: groupChangelogNotes(e.notes) }));
    const catCounts = { new: 0, improved: 0, perf: 0, fixed: 0, removed: 0 };
    let totalCount = 0;
    for (const e of parsedEntries) {
        for (const g of e.groups) {
            catCounts[g.category] = (catCounts[g.category] || 0) + g.items.length;
            totalCount += g.items.length;
        }
    }
    const presentCats = CHANGELOG_CATEGORIES.filter(c => catCounts[c] > 0);
    const effectiveCat = activeCat !== "all" && !catCounts[activeCat] ? "all" : activeCat;
    const collapsibleIds = [];
    const filteredEntries = parsedEntries
        .map(e => {
            const visibleGroups = effectiveCat === "all" ? e.groups : e.groups.filter(g => g.category === effectiveCat);
            const flatItems = [];
            for (const g of visibleGroups) {
                for (let i = 0; i < g.items.length; i++) {
                    const item = g.items[i];
                    const itemId = \`\${e.version}:\${g.category}:\${i}\`;
                    const model = resolveChangelogItemModel(item);
                    if (model.hasDetails) collapsibleIds.push(itemId);
                    flatItems.push({ category: g.category, item, itemId });
                }
            }
            return { ...e, visibleGroups, flatItems };
        })
        .filter(e => e.flatItems.length > 0 || (effectiveCat === "all" && !e.groups.length));

    const hasFilterTabs = presentCats.length >= 2;
    const showBulkToggle = collapsibleIds.length >= 2;
    const allExpanded = showBulkToggle && collapsibleIds.every(id => Boolean(expandedMap[id]));
    const toggleAll = () => {
        if (allExpanded) {
            setExpandedMap({});
            return;
        }
        const next = { ...expandedMap };
        for (const id of collapsibleIds) next[id] = true;
        setExpandedMap(next);
    };
    const toggleOne = id => {
        setExpandedMap(prev => ({ ...prev, [id]: !prev[id] }));
    };

    const hideSingleCurrentHeader =
        entries.length === 1 &&
        filteredEntries.length === 1 &&
        compareVersions(filteredEntries[0].version, current) === 0 &&
        !filteredEntries[0].date;

    const showSingleCatTopbar = !hasFilterTabs && showBulkToggle;
    const expandAllBtn = showBulkToggle && h("button", {
        type: "button",
        className: "uspp-changelog-expand-all",
        "aria-pressed": allExpanded ? "true" : "false",
        onClick: toggleAll,
    }, allExpanded ? (t.collapseAll || "Collapse all") : (t.expandAll || "Expand all"));

    return h("div", {
        className: "uspp-changelog",
        "data-single-cat": hasFilterTabs ? undefined : "1",
        "data-has-topbar": showSingleCatTopbar ? "1" : undefined,
    },
        hasFilterTabs
            ? h("div", { className: "uspp-changelog-filters", role: "tablist" },
                h("button", {
                    type: "button",
                    role: "tab",
                    "aria-selected": effectiveCat === "all",
                    className: "uspp-changelog-filter",
                    "data-cat": "all",
                    "data-active": effectiveCat === "all" ? "true" : undefined,
                    onClick: () => setActiveCat("all"),
                }, h("span", null, t.allFilter), h("span", { className: "uspp-changelog-filter-count" }, String(totalCount))),
                presentCats.map(cat => h("button", {
                    key: cat,
                    type: "button",
                    role: "tab",
                    "aria-selected": effectiveCat === cat,
                    className: "uspp-changelog-filter",
                    "data-cat": cat,
                    "data-active": effectiveCat === cat ? "true" : undefined,
                    onClick: () => setActiveCat(cat),
                },
                h("span", { className: "uspp-changelog-filter-dot", "aria-hidden": "true" }),
                h("span", null, t.categories[cat] || cat),
                h("span", { className: "uspp-changelog-filter-count" }, String(catCounts[cat])))),
                expandAllBtn)
            : (showSingleCatTopbar && h("div", { className: "uspp-changelog-topbar" },
                h("span", { className: "uspp-changelog-topbar-count" }, \`\${totalCount} \${presentCats.length === 1 ? (t.categories[presentCats[0]] || "") : ""}\`.trim()),
                expandAllBtn)),
        !filteredEntries.length
            ? h("div", { className: "uspp-empty" }, t.emptyCategory)
            : h("div", { className: "uspp-changelog-entries" },
                filteredEntries.map(e => h("section", { key: e.version, className: "uspp-changelog-entry", "data-uspp-changelog-version": e.version },
                    !hideSingleCurrentHeader && h("div", { className: "uspp-changelog-ver-head" },
                        h("div", { className: "uspp-changelog-ver-title" },
                            h("span", { className: "uspp-changelog-ver-num" }, \`v\${e.version}\`),
                            e.date && h("span", { className: "uspp-muted uspp-small" }, \` · \${e.date}\`)),
                        compareVersions(e.version, current) === 0 && h("span", { className: "uspp-changelog-installed" }, t.installedBadge)),
                    e.flatItems.length > 0 && h("div", { className: "uspp-changelog-items" },
                        e.flatItems.map(row => renderChangelogItemRow(
                            row.item,
                            row.itemId,
                            row.category,
                            t,
                            Boolean(expandedMap[row.itemId]),
                            () => toggleOne(row.itemId),
                        )))))));
}

/** 更新日志弹窗:entries 缺省为全部 */
export function openChangelog({ entries = CHANGELOG, title } = {}) {
    const key = "uspp-changelog";
    const t = getUpdateUiStrings();
    const resolvedTitle = title ?? t.whatsNewTitle;
    openModal(() => h(ModalCard, { title: resolvedTitle, subtitle: t.installedSubtitle(VERSION), width: 600, onClose: () => closeModal(key) }, h(ChangelogList, { entries })), { modalKey: key });
    return key;
}`;

export function patchUpdatesTab(src) {
  let out = src;
  if (out.includes(UPDATES_REACT_IMPORT_OLD)) {
    out = out.replace(UPDATES_REACT_IMPORT_OLD, UPDATES_REACT_IMPORT_NEW);
  } else if (!out.includes("useState")) {
    throw new Error("USPP core/settings/UpdatesTab.js missing react import anchor");
  }
  if (!out.includes(UPDATES_TAB_OLD)) {
    throw new Error("USPP core/settings/UpdatesTab.js missing ChangelogList notes anchor");
  }
  const anchor = "const when = t =>";
  if (!out.includes(anchor)) {
    throw new Error("USPP core/settings/UpdatesTab.js missing helper anchor");
  }
  return out
    .replace(anchor, () => `${INLINE_MD_HELPER}\n\n${UPDATE_I18N_HELPER}\n\n${CHANGELOG_CATEGORY_HELPER}\n\n${anchor}`)
    .replace(UPDATES_TAB_OLD, () => UPDATES_TAB_NEW);
}

const LIGHT_TOKEN_OLD = `--uspp-button-ghost-hover:rgb(0 0 0 / .06);`;
const LIGHT_TOKEN_NEW = `--uspp-button-ghost-hover:rgb(0 0 0 / .06);--uspp-color-scheme:light;--uspp-accent:#1a73e8;--uspp-fg-warning:#e37400;--uspp-divider:rgb(0 0 0 / .1);--uspp-divider-soft:rgb(0 0 0 / .07);--uspp-tonal-surface:rgb(0 0 0 / .038);--uspp-tonal-chip:rgb(0 0 0 / .05);--uspp-tonal-code:rgb(0 0 0 / .055);--uspp-scope-fg:#334155;--uspp-scope-bg:rgb(15 23 42 / .06);--uspp-scope-bd:rgb(15 23 42 / .16);--uspp-sb-thumb:rgb(0 0 0 / .18);--uspp-sb-thumb-hover:rgb(0 0 0 / .34);--uspp-cat-new-fg:#15803d;--uspp-cat-new-bg:rgb(21 128 61 / .1);--uspp-cat-new-bd:rgb(21 128 61 / .22);--uspp-cat-improved-fg:#1a73e8;--uspp-cat-improved-bg:rgb(26 115 232 / .1);--uspp-cat-improved-bd:rgb(26 115 232 / .22);--uspp-cat-perf-fg:#7c3aed;--uspp-cat-perf-bg:rgb(124 58 237 / .1);--uspp-cat-perf-bd:rgb(124 58 237 / .22);--uspp-cat-fixed-fg:#b45309;--uspp-cat-fixed-bg:rgb(180 83 9 / .1);--uspp-cat-fixed-bd:rgb(180 83 9 / .24);--uspp-cat-removed-fg:#be123c;--uspp-cat-removed-bg:rgb(190 18 60 / .1);--uspp-cat-removed-bd:rgb(190 18 60 / .22);`;
const DARK_TOKEN_OLD = `--uspp-button-ghost-hover:rgb(255 255 255 / .08);`;
const DARK_TOKEN_NEW = `--uspp-button-ghost-hover:rgb(255 255 255 / .08);--uspp-color-scheme:dark;--uspp-accent:#8ab4f8;--uspp-fg-warning:#fdd663;--uspp-divider:rgb(255 255 255 / .1);--uspp-divider-soft:rgb(255 255 255 / .07);--uspp-tonal-surface:rgb(255 255 255 / .045);--uspp-tonal-chip:rgb(255 255 255 / .065);--uspp-tonal-code:rgb(255 255 255 / .068);--uspp-scope-fg:#dce3f2;--uspp-scope-bg:rgb(148 163 184 / .14);--uspp-scope-bd:rgb(148 163 184 / .28);--uspp-sb-thumb:rgb(255 255 255 / .18);--uspp-sb-thumb-hover:rgb(255 255 255 / .35);--uspp-cat-new-fg:#4ade80;--uspp-cat-new-bg:rgb(74 222 128 / .12);--uspp-cat-new-bd:rgb(74 222 128 / .24);--uspp-cat-improved-fg:#8ab4f8;--uspp-cat-improved-bg:rgb(138 180 248 / .13);--uspp-cat-improved-bd:rgb(138 180 248 / .26);--uspp-cat-perf-fg:#c084fc;--uspp-cat-perf-bg:rgb(192 132 252 / .13);--uspp-cat-perf-bd:rgb(192 132 252 / .26);--uspp-cat-fixed-fg:#fbbf24;--uspp-cat-fixed-bg:rgb(251 191 36 / .12);--uspp-cat-fixed-bd:rgb(251 191 36 / .24);--uspp-cat-removed-fg:#fb7185;--uspp-cat-removed-bg:rgb(251 113 133 / .13);--uspp-cat-removed-bd:rgb(251 113 133 / .26);`;

const STYLES_OLD = `.uspp-notify-stack { position: fixed; right: 16px; bottom: 16px; z-index: 2147483600; display: flex; flex-direction: column; gap: 8px; width: min(360px, calc(100vw - 32px)); pointer-events: none; }
.uspp-notify { display: flex; align-items: flex-start; gap: 10px; padding: 10px 8px 10px 14px; border-radius: 14px; background: var(--uspp-surface-l2); color: var(--uspp-fg-primary); border: 1px solid var(--uspp-border-l2); box-shadow: 0 8px 32px rgb(0 0 0 / .3); font-size: 14px; pointer-events: auto; animation: uspp-fade .12s ease-out; }
.uspp-notify[data-clickable] { cursor: pointer; }
.uspp-notify[data-type="ERROR"] { border-color: var(--uspp-fg-danger); }
.uspp-notify-text { flex: 1; min-width: 0; }
.uspp-notify-title { font-weight: 600; }
.uspp-notify-body { color: var(--uspp-fg-secondary); font-size: 13px; margin-top: 2px; word-break: break-word; }`;

const STYLES_NEW = `.uspp-notify-stack { position: fixed; right: 16px; bottom: 16px; z-index: 2147483600; display: flex; flex-direction: column; gap: 8px; width: min(388px, calc(100vw - 32px)); pointer-events: none !important; }
.uspp-notify { --uspp-notify-accent: var(--uspp-accent); position: relative; overflow: hidden; display: flex; flex-direction: column; gap: 11px; padding: 14px 16px 13px; border-radius: 16px; background: var(--uspp-surface-l2); color: var(--uspp-fg-primary); border: 1px solid var(--uspp-border-l2); box-shadow: 0 12px 36px rgb(0 0 0 / .34); font-size: 14px; line-height: 1.45; pointer-events: auto; animation: uspp-fade .12s ease-out; transition: border-color .15s, background .15s; }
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
.uspp-notify-body { color: var(--uspp-fg-secondary); font-size: 13px; line-height: 1.5; overflow-wrap: break-word; }
.uspp-notify-progress { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: var(--uspp-notify-accent); opacity: .7; transform-origin: left center; animation: uspp-countdown linear forwards; pointer-events: none; }
.uspp-notify[data-type="ERROR"] .uspp-notify-progress { opacity: .85; }
.uspp-notify[data-type="WARNING"] .uspp-notify-progress, .uspp-notify[data-type="WARN"] .uspp-notify-progress { opacity: .75; }
.uspp-notify[data-paused] .uspp-notify-progress { animation-play-state: paused; opacity: .35; }
@keyframes uspp-countdown { from { transform: scaleX(1); } to { transform: scaleX(0); } }
.uspp-update-head { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.uspp-update-brand { width: 18px; height: 18px; display: block; flex: none; }
.uspp-update-ver { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 9999px; background: var(--uspp-tonal-chip); border: 1px solid var(--uspp-divider-soft); color: var(--uspp-fg-secondary); font: 600 11px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: .01em; }
.uspp-update-body { display: flex; flex-direction: column; gap: 11px; }
.uspp-update-list { display: grid; grid-template-columns: max-content minmax(0, 1fr); column-gap: 10px; row-gap: 8px; align-items: center; }
.uspp-update-item-col { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.uspp-update-item-title { display: block; min-width: 0; font-size: 13px; font-weight: 500; line-height: 1.42; color: var(--uspp-fg-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.uspp-update-item-title .uspp-inline-code { padding: 1px 4px; border-radius: 4px; font-size: 11.75px; font-weight: 500; }
.uspp-update-item-desc { font-size: 12px; line-height: 1.5; color: var(--uspp-fg-secondary); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.uspp-update-item-desc .uspp-inline-code { padding: 0 4px; font-size: 11px; }
.uspp-update-more { grid-column: 2; font-size: 11.5px; line-height: 1.3; color: var(--uspp-fg-tertiary); }
.uspp-update-cta { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 10px; border-top: 1px solid var(--uspp-divider); font-size: 12px; }
.uspp-update-status { color: var(--uspp-fg-tertiary); }
.uspp-update-hint-paused { display: none; }
.uspp-notify[data-paused] .uspp-update-hint-idle { display: none; }
.uspp-notify[data-paused] .uspp-update-hint-paused { display: inline; }
.uspp-update-link { color: var(--uspp-accent); font-weight: 500; }
.uspp-inline-strong { font-weight: 600; color: var(--uspp-fg-primary); }
.uspp-inline-code { padding: 1px 5px; border-radius: 4px; background: var(--uspp-tonal-code); color: var(--uspp-fg-primary); font: 12px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.uspp-inline-code-nowrap { white-space: nowrap; }`;

const USPP_ROOT_CSS_OLD = `uspp-root { position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; }`;
const USPP_ROOT_CSS_NEW = `uspp-root { position: fixed; inset: 0; z-index: 2147483500; pointer-events: none; color-scheme: var(--uspp-color-scheme, light dark); }
.uspp-modal-body::-webkit-scrollbar, .uspp-palette-list::-webkit-scrollbar, .uspp-error-detail::-webkit-scrollbar, .uspp-stack::-webkit-scrollbar { width: 9px; height: 9px; background: transparent; }
.uspp-modal-body::-webkit-scrollbar-track, .uspp-palette-list::-webkit-scrollbar-track, .uspp-error-detail::-webkit-scrollbar-track, .uspp-stack::-webkit-scrollbar-track, .uspp-modal-body::-webkit-scrollbar-corner { margin-block: 8px; background: transparent; }
.uspp-modal-body::-webkit-scrollbar-thumb, .uspp-palette-list::-webkit-scrollbar-thumb, .uspp-error-detail::-webkit-scrollbar-thumb, .uspp-stack::-webkit-scrollbar-thumb { background-color: var(--uspp-sb-thumb); background-clip: content-box; border: 3px solid transparent; border-radius: 9999px; min-height: 36px; }
.uspp-modal-body::-webkit-scrollbar-thumb:hover, .uspp-modal-body::-webkit-scrollbar-thumb:active, .uspp-palette-list::-webkit-scrollbar-thumb:hover, .uspp-error-detail::-webkit-scrollbar-thumb:hover, .uspp-stack::-webkit-scrollbar-thumb:hover { background-color: var(--uspp-sb-thumb-hover); }`;

const CHANGELOG_CSS_OLD = `.uspp-changelog-notes { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }`;
const CHANGELOG_CSS_NEW = `.uspp-modal-body { overscroll-behavior: contain; padding: 4px 18px 20px 24px; }
.uspp-changelog { display: flex; flex-direction: column; }
.uspp-changelog[data-single-cat="1"]:not([data-has-topbar="1"]) { margin-top: 6px; border-top: 1px solid var(--uspp-divider); }
.uspp-changelog-badge { --cat-fg: var(--uspp-cat-improved-fg); --cat-bg: var(--uspp-cat-improved-bg); --cat-bd: var(--uspp-cat-improved-bd); display: inline-flex; align-items: center; justify-content: center; height: 20px; padding: 0 7px; border-radius: 5px; border: 1px solid var(--cat-bd); background: var(--cat-bg); color: var(--cat-fg); font: 600 11px/1 system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing: .015em; white-space: nowrap; flex: none; box-sizing: border-box; }
.uspp-changelog-badge[data-cat="new"] { --cat-fg: var(--uspp-cat-new-fg); --cat-bg: var(--uspp-cat-new-bg); --cat-bd: var(--uspp-cat-new-bd); }
.uspp-changelog-badge[data-cat="improved"] { --cat-fg: var(--uspp-cat-improved-fg); --cat-bg: var(--uspp-cat-improved-bg); --cat-bd: var(--uspp-cat-improved-bd); }
.uspp-changelog-badge[data-cat="perf"] { --cat-fg: var(--uspp-cat-perf-fg); --cat-bg: var(--uspp-cat-perf-bg); --cat-bd: var(--uspp-cat-perf-bd); }
.uspp-changelog-badge[data-cat="fixed"] { --cat-fg: var(--uspp-cat-fixed-fg); --cat-bg: var(--uspp-cat-fixed-bg); --cat-bd: var(--uspp-cat-fixed-bd); }
.uspp-changelog-badge[data-cat="removed"] { --cat-fg: var(--uspp-cat-removed-fg); --cat-bg: var(--uspp-cat-removed-bg); --cat-bd: var(--uspp-cat-removed-bd); }
.uspp-changelog-badge-toast { width: 100%; height: 20px; padding: 0 7px; font-size: 10.5px; }
.uspp-changelog-badge-toast[data-with-desc="1"] { align-self: start; margin-top: 1px; }
.uspp-changelog-filters { position: sticky; top: -4px; z-index: 3; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: -4px; padding-top: 8px; background: var(--uspp-surface-l1); box-shadow: 0 -8px 0 var(--uspp-surface-l1); border-bottom: 1px solid var(--uspp-divider); }
.uspp-changelog-filter { --cat-fg: var(--uspp-accent); position: relative; display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 11px; margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent; border-radius: 6px 6px 0 0; background: transparent; color: var(--uspp-fg-secondary); font: 500 12.5px/1 inherit; cursor: pointer; transition: color .14s, border-color .14s, background .14s; }
.uspp-changelog-filter:hover { color: var(--uspp-fg-primary); background: var(--uspp-button-ghost-hover); }
.uspp-changelog-filter[data-cat="new"] { --cat-fg: var(--uspp-cat-new-fg); }
.uspp-changelog-filter[data-cat="improved"] { --cat-fg: var(--uspp-cat-improved-fg); }
.uspp-changelog-filter[data-cat="perf"] { --cat-fg: var(--uspp-cat-perf-fg); }
.uspp-changelog-filter[data-cat="fixed"] { --cat-fg: var(--uspp-cat-fixed-fg); }
.uspp-changelog-filter[data-cat="removed"] { --cat-fg: var(--uspp-cat-removed-fg); }
.uspp-changelog-filter-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--cat-fg); flex: none; opacity: .88; }
.uspp-changelog-filter[data-active="true"] { color: var(--uspp-fg-primary); font-weight: 600; border-bottom-color: var(--cat-fg); }
.uspp-changelog-filter[data-cat]:not([data-cat="all"])[data-active="true"] { color: var(--cat-fg); }
.uspp-changelog-filter-count { font-size: 11px; opacity: .65; font-variant-numeric: tabular-nums; }
.uspp-changelog-topbar { position: sticky; top: -4px; z-index: 3; display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: -4px; padding: 6px 0 8px; background: var(--uspp-surface-l1); box-shadow: 0 -8px 0 var(--uspp-surface-l1); border-bottom: 1px solid var(--uspp-divider); }
.uspp-changelog-topbar-count { font-size: 12px; font-weight: 500; color: var(--uspp-fg-secondary); font-variant-numeric: tabular-nums; }
.uspp-changelog-expand-all { margin-left: auto; display: inline-flex; align-items: center; height: 26px; padding: 0 10px; border-radius: 6px; border: 1px solid var(--uspp-divider); background: var(--uspp-tonal-surface); color: var(--uspp-fg-secondary); font: 500 11.75px/1 inherit; cursor: pointer; white-space: nowrap; transition: color .14s, background .14s, border-color .14s; }
.uspp-changelog-filters .uspp-changelog-expand-all { align-self: center; margin-bottom: 2px; }
.uspp-changelog-expand-all:hover { color: var(--uspp-fg-primary); background: var(--uspp-button-ghost-hover); border-color: var(--uspp-ring); }
.uspp-changelog-entries { display: flex; flex-direction: column; gap: 16px; padding-top: 2px; }
.uspp-changelog-entry { display: flex; flex-direction: column; }
.uspp-changelog-ver-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 12px; padding: 7px 12px; border-radius: 9px; background: var(--uspp-tonal-surface); }
.uspp-changelog-ver-title { display: inline-flex; align-items: baseline; flex-wrap: wrap; gap: 2px; min-width: 0; }
.uspp-changelog-ver-num { font: 600 14px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--uspp-fg-primary); }
.uspp-changelog-installed { display: inline-flex; align-items: center; height: 19px; padding: 0 8px; border-radius: 9999px; background: color-mix(in srgb, var(--uspp-accent) 14%, transparent); color: var(--uspp-accent); font-size: 11px; font-weight: 600; white-space: nowrap; flex: none; }
.uspp-changelog-items { display: flex; flex-direction: column; }
.uspp-changelog-item { --item-accent: var(--uspp-cat-improved-fg); display: flex; flex-direction: column; gap: 4px; padding: 10px 0; }
.uspp-changelog-item:first-child { padding-top: 10px; }
.uspp-changelog-item:last-child { padding-bottom: 4px; }
.uspp-changelog-item + .uspp-changelog-item { border-top: 1px solid var(--uspp-divider-soft); }
.uspp-changelog-item[data-cat="new"] { --item-accent: var(--uspp-cat-new-fg); }
.uspp-changelog-item[data-cat="improved"] { --item-accent: var(--uspp-cat-improved-fg); }
.uspp-changelog-item[data-cat="perf"] { --item-accent: var(--uspp-cat-perf-fg); }
.uspp-changelog-item[data-cat="fixed"] { --item-accent: var(--uspp-cat-fixed-fg); }
.uspp-changelog-item[data-cat="removed"] { --item-accent: var(--uspp-cat-removed-fg); }
.uspp-changelog-item-trigger { appearance: none; -webkit-appearance: none; width: calc(100% + 16px); margin: 0 -8px; padding: 7px 8px; border: 0; border-radius: 10px; background: transparent; color: inherit; font: inherit; text-align: left; display: flex; flex-direction: column; gap: 7px; cursor: pointer; transition: background .14s; }
.uspp-changelog-item-trigger:hover { background: var(--uspp-button-ghost-hover); }
.uspp-changelog-item-trigger:focus-visible { outline: 2px solid var(--uspp-accent); outline-offset: -2px; }
.uspp-changelog-item-static { display: flex; flex-direction: column; gap: 7px; padding: 4px 0; }
.uspp-changelog-item-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; width: 100%; }
.uspp-changelog-scopes { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 5px; min-width: 0; }
.uspp-changelog-scope { display: inline-flex; align-items: center; height: 20px; padding: 0 7.5px; border-radius: 5px; background: var(--uspp-scope-bg); border: 1px solid var(--uspp-scope-bd); color: var(--uspp-scope-fg); font: 500 11px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: .01em; white-space: nowrap; box-sizing: border-box; }
.uspp-changelog-scope-more { font-weight: 600; }
.uspp-changelog-item-toggle { margin-left: auto; display: inline-flex; align-items: center; gap: 3px; height: 20px; padding: 0 6px; border-radius: 5px; color: var(--uspp-fg-secondary); font-size: 11.5px; font-weight: 500; white-space: nowrap; transition: color .14s, background .14s; }
.uspp-changelog-item-trigger:hover .uspp-changelog-item-toggle { color: var(--uspp-fg-primary); background: var(--uspp-tonal-chip); }
.uspp-changelog-chevron { flex: none; opacity: .82; transition: transform .16s ease; }
.uspp-changelog-item[data-expanded="true"] .uspp-changelog-chevron { transform: rotate(180deg); }
.uspp-changelog-item-title { font-size: 14.25px; font-weight: 600; line-height: 1.44; letter-spacing: -0.01em; color: var(--uspp-fg-primary); }
.uspp-changelog-item-title .uspp-inline-code { padding: 1px 6px; border-radius: 5px; font-size: 12.75px; font-weight: 600; }
.uspp-changelog-details { margin: 2px 0 4px; padding: 10px 13px 10px 14px; border-radius: 10px; background: var(--uspp-tonal-surface); border: 1px solid var(--uspp-divider-soft); animation: uspp-fade .12s ease-out; }
.uspp-changelog-item-body { font-size: 13px; line-height: 1.58; color: var(--uspp-fg-secondary); overflow-wrap: break-word; }
.uspp-changelog-item-body .uspp-inline-code, .uspp-changelog-subitems .uspp-inline-code { padding: 1px 5px; border-radius: 4px; background: var(--uspp-tonal-code); color: var(--uspp-fg-primary); font-size: 11.5px; }
.uspp-changelog-subitems { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 7px; }
.uspp-changelog-subitem { position: relative; padding-left: 14px; font-size: 12.75px; line-height: 1.56; color: var(--uspp-fg-secondary); overflow-wrap: break-word; }
.uspp-changelog-subitem::before { content: ""; position: absolute; left: 1px; top: 7.5px; width: 5px; height: 5px; border-radius: 50%; background: color-mix(in srgb, var(--item-accent) 72%, var(--uspp-fg-secondary)); }
.uspp-changelog-subitem-title { font-weight: 600; color: var(--uspp-fg-primary); }
.uspp-changelog-subitem-sep { color: var(--uspp-fg-tertiary); }
.uspp-changelog-subitem-body { color: var(--uspp-fg-secondary); }
.uspp-changelog-notes { margin: 0; padding-left: 16px; display: flex; flex-direction: column; gap: 7px; line-height: 1.55; color: var(--uspp-fg-secondary); }`;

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

const ROOT_JS_OLD = `let root = null, host = null, shadow = null, retry = 0;`;
const ROOT_JS_NEW = `let root = null, host = null, shadow = null, retry = 0, retryInteractive = false;`;
const ROOT_ENSURE_OLD = `export function ensureRoot({ interactive = false } = {}) {
    if (interactive) wantUi();
    if (root) {
        if (host && !host.isConnected && document.body) document.body.appendChild(host);
        return true;
    }
    const R = getRenderer();
    if (!R || !document.body) {
        // 渲染器或 <body> 还没好:稍后自动再试,已登记的弹窗届时显示
        if (!retry) retry = setTimeout(() => { retry = 0; ensureRoot(); }, 300);
        return false;
    }`;
const ROOT_ENSURE_NEW = `export function ensureRoot({ interactive = false } = {}) {
    if (interactive) { wantUi(); retryInteractive = true; }
    if (root) {
        if (host && !host.isConnected && document.body) {
            document.body.appendChild(host);
            if (shadow) attachShadowStyles(shadow);
        }
        return true;
    }
    const R = getRenderer();
    if (!R || !document.body) {
        // 渲染器或 <body> 还没好:稍后自动再试,已登记的弹窗届时显示
        if (!retry) retry = setTimeout(() => {
            const nextInteractive = retryInteractive;
            retry = 0;
            retryInteractive = false;
            ensureRoot({ interactive: nextInteractive });
        }, 300);
        return false;
    }
    retryInteractive = false;`;

export function patchRootJs(src) {
  if (!src.includes(ROOT_JS_OLD) || !src.includes(ROOT_ENSURE_OLD)) {
    throw new Error("USPP core/ui/root.js missing ensureRoot() anchor");
  }
  return src.replace(ROOT_JS_OLD, () => ROOT_JS_NEW).replace(ROOT_ENSURE_OLD, () => ROOT_ENSURE_NEW);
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
    [join(usppDir, "core/ui/root.js"), patchRootJs],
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
