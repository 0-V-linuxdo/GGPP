/** Rendered Gemini markdown (DOM) back to Markdown text. Covers what replies actually use. */

const SKIP = new Set([
  "BUTTON",
  "MAT-ICON",
  "GEM-ICON",
  "SVG",
  "STYLE",
  "SCRIPT",
  "SOURCES-CAROUSEL-INLINE",
  "SOURCE-FOOTNOTE",
  "THINKING-OVERLAY",
  "MODEL-THOUGHTS",
  "MESSAGE-ACTIONS",
]);

const SKIP_TEST_IDS = new Set([
  "spark-thinking-steps",
  "spark-thinking-steps-header",
  "chat-turn-thinking",
  "subagent-status",
  "chat-response-action-bar",
]);

function isGgppInjectedElement(el: HTMLElement): boolean {
  if (el.getAttribute?.("data-ggpp-own") !== null) return true;
  const id = el.getAttribute?.("id") ?? "";
  if (id.startsWith("ggpp-")) return true;
  const cls = typeof el.className === "string" ? el.className : (el.getAttribute?.("class") ?? "");
  return /\bggpp-/.test(cls);
}

function inline(node: Node): string {
  let out = "";
  for (const child of node.childNodes) out += convert(child, 0);
  return out;
}

function convert(node: Node, depth: number): string {
  if (node.nodeType === 3) return node.textContent ?? "";
  if (node.nodeType !== 1) return "";
  const el = node as HTMLElement;
  const testId = el.getAttribute?.("data-testid") ?? el.getAttribute?.("data-test-id") ?? "";
  if (
    SKIP.has(el.tagName) ||
    (testId && SKIP_TEST_IDS.has(testId)) ||
    el.classList?.contains?.("cdk-visually-hidden") ||
    el.classList?.contains?.("sr-only") ||
    el.classList?.contains?.("visually-hidden") ||
    el.classList?.contains?.("code-block-decoration") ||
    el.hasAttribute?.("data-suppress-highlight-to-ask") ||
    el.getAttribute?.("aria-hidden") === "true" ||
    isGgppInjectedElement(el)
  )
    return "";
  const hasDataMath = el.getAttribute?.("data-math") !== null;
  const isMathBlock =
    el.classList?.contains?.("math-block") ||
    el.classList?.contains?.("katex-display") ||
    (hasDataMath && Boolean(el.querySelector?.(".katex-display")));
  if (
    isMathBlock ||
    hasDataMath ||
    el.classList?.contains?.("math-inline") ||
    el.classList?.contains?.("katex")
  ) {
    const tex = (
      el.getAttribute?.("data-math") ??
      el.querySelector?.("annotation[encoding='application/x-tex']")?.textContent ??
      el.querySelector?.(".katex-html")?.textContent ??
      ""
    ).trim();
    if (tex) {
      return isMathBlock ? `\n\n$$${tex}$$\n\n` : `$${tex}$`;
    }
  }
  const tag = el.tagName;
  switch (tag) {
    case "H1": case "H2": case "H3": case "H4": case "H5": case "H6":
      return `\n\n${"#".repeat(Number(tag[1]))} ${inline(el).trim()}\n\n`;
    case "P":
      return `\n\n${inline(el).trim()}\n\n`;
    case "BR":
      return "\n";
    case "HR":
      return "\n\n---\n\n";
    case "STRONG": case "B":
      return `**${inline(el)}**`;
    case "EM": case "I":
      return `*${inline(el)}*`;
    case "DEL": case "S":
      return `~~${inline(el)}~~`;
    case "CODE":
      return el.closest("pre") ? (el.textContent ?? "") : `\`${el.textContent ?? ""}\``;
    case "PRE": {
      const lang =
        el
          .closest?.("code-block, [data-testid='code-block'], [data-test-id='code-block']")
          ?.querySelector?.(
            ".code-block-decoration span, .code-block-decoration, [data-testid='code-block-language'], [data-test-id='code-block-language'], [data-suppress-highlight-to-ask] span, [data-suppress-highlight-to-ask]",
          )
          ?.textContent?.trim()
          .toLowerCase() ?? "";
      return `\n\n\`\`\`${/^[\w+#-]{1,20}$/.test(lang) ? lang : ""}\n${(el.textContent ?? "").replace(/\n$/, "")}\n\`\`\`\n\n`;
    }
    case "A": {
      const href = el.getAttribute("href");
      const text = inline(el).trim();
      return href && /^https?:/.test(href) ? `[${text || href}](${href})` : text;
    }
    case "IMG": {
      const src = el.getAttribute("src");
      return src && /^https?:/.test(src) ? `![${el.getAttribute("alt") ?? "image"}](${src})` : "";
    }
    case "BLOCKQUOTE":
      return `\n\n${inline(el).trim().split("\n").map((l) => `> ${l}`).join("\n")}\n\n`;
    case "UL": case "OL": {
      const items = [...el.children].filter((c) => c.tagName === "LI");
      const lines = items.map((li, i) => {
        const marker = tag === "OL" ? `${i + 1}.` : "-";
        const body = [...li.childNodes].map((c) => convert(c, depth + 1)).join("").trim().replace(/\n{2,}/g, "\n");
        return `${"  ".repeat(depth)}${marker} ${body.replace(/\n/g, `\n${"  ".repeat(depth + 1)}`)}`;
      });
      return `\n\n${lines.join("\n")}\n\n`;
    }
    case "TABLE": {
      const rows = [...el.querySelectorAll("tr")].map((tr) =>
        [...tr.children].map((c) => inline(c).trim().replace(/\|/g, "\\|").replace(/\s*\n+\s*/g, "<br>")),
      );
      if (!rows.length) return "";
      const head = `| ${rows[0].join(" | ")} |\n| ${rows[0].map(() => "---").join(" | ")} |`;
      return `\n\n${[head, ...rows.slice(1).map((r) => `| ${r.join(" | ")} |`)].join("\n")}\n\n`;
    }
    default:
      return [...el.childNodes].map((c) => convert(c, depth)).join("");
  }
}

export function toMarkdown(root: Element) {
  return convert(root, 0).replace(/\n{3,}/g, "\n\n").trim();
}
