import { definePlugin } from "../../shims/types";
import { coerceListSetting } from "../../runtime";
import { h, icon, isVisible } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import {
  collectPopupSections,
  isMentionPopup,
  isUnconnectedMentionRow,
  isUnconnectedSectionHeader,
  MENTION_POPUP_SEL,
} from "../betterMentions/dom";
import { composerHasQuoteBanner, composerHasStagedAttachments, type GeminiApi } from "../gemini";
import type { UiApi } from "../ui";

/**
 * Automatically reconnect user-specified MCP connectors / custom apps when
 * Gemini disconnects mid-task and shows the inline "Continue" prompt or the
 * "Connect this MCP server" confirmation dialog.
 */

export const CONNECTOR_CARD_PROMPT_RE =
  /gemini can use this app to help with your request|use this app to help|gemini\s*可以使用此应用|使用此应用来协助|gemini\s*可以使用此應用(?:程式)?|使用此應用(?:程式)?來協助/i;

export const MCP_DIALOG_RE =
  /connect this mcp server|model context protocol\s*\(mcp\)|连接此\s*mcp\s*服务器|連接此\s*mcp\s*伺服器/i;

const CONTINUE_BTN_RE = /^(?:continue|connect|reconnect|继续|繼續|连接|連接|重新连接|重新連接)$/i;
const DISMISS_BTN_RE = /^(?:no thanks|cancel|dismiss|不用了|不用謝|取消)$/i;
const CONNECT_BTN_RE = /^(?:connect|reconnect|连接|連接|重新连接|重新連接)$/i;
const RISK_LABEL_RE =
  /understand and accept|security and privacy risks|了解并接受|瞭解並接受|安全与隐私风险|安全及隐私风险|安全與隱私風險|安全及隱私風險/i;

export const PENDING_HANDOFF_MS = 15_000;
const CARD_CLICK_COOLDOWN_MS = 30_000;
const CONNECT_CLICK_COOLDOWN_MS = 3_000;
const CHECKBOX_COOLDOWN_MS = 800;

/** Normalize user-configured connector names or URLs/hosts into lowercase tokens. */
export function parseConnectorAllowlist(raw: unknown): string[] {
  return coerceListSetting(raw)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

const CONNECTOR_SECTION_RE =
  /^(?:connectors?|extensions?|apps?|tools?|连接器|連接器|扩展|擴展|擴充功能|应用|應用|应用程序|應用程式|工具)$/i;

const CLOSED_OVERLAY_SEL =
  "[aria-hidden='true'], [hidden], [data-closed], [data-ending-style], [data-state='closed']";

const MENTION_HOST_OR_POPUP_SEL =
  "#at-mentions-v2-panel, [id^='at-mentions-'], .at-mentions-v2-panel, .at-mentions-menu-redesign-panel, at-mentions-menu, at-mention-menu, mention-menu, .cdk-overlay-pane .mat-mdc-menu-panel, .cdk-overlay-pane .mat-mdc-autocomplete-panel";

const MO_SKIP_EDITOR_SEL = "[data-ggpp-silent-mask], [data-lexical-editor], rich-textarea, .ql-editor, #ggpp-layer";
const MO_SKIP_COMPOSER_SEL = "input-container, input-area-v2, [data-chat-composer-dock]";
const MO_MARKDOWN_STREAM_SEL = "message-content, .markdown, .markdown-main-panel, [data-model-response-turn-id]";
const CONNECTOR_STREAM_INTEREST_SEL =
  "button, [role='button'], [role='dialog'], [role='alertdialog'], dialog, mat-dialog-container, [data-at-mention-chip], [data-mention-name], [data-mention-tool-name], .query-mention-chip, .inline-chip, [data-chip-raw-text]";

/**
 * Check whether an overlay/card/button element is genuinely open and visible,
 * filtering out Base UI closing/closed portals (`[data-closed]`, `[data-ending-style]`, `opacity: 0`).
 */
export function isOverlayElementVisible(
  el: Element | null | undefined,
  checkVisible: (node: Element) => boolean = isVisible,
): boolean {
  if (!el) return false;
  if (el.closest?.(CLOSED_OVERLAY_SEL)) return false;
  const popover = el.closest?.(".cdk-overlay-popover") as HTMLElement | null;
  if (popover) {
    try {
      if (typeof popover.matches === "function" && !popover.matches(":popover-open")) return false;
    } catch {
      /* ignore environments without :popover-open */
    }
  }
  if (
    checkVisible === isVisible &&
    typeof window !== "undefined" &&
    typeof window.getComputedStyle === "function"
  ) {
    try {
      const cs = window.getComputedStyle(el);
      const allowSilentMentionOpacity =
        typeof document !== "undefined" &&
        Boolean(document.documentElement?.hasAttribute?.("data-ggpp-silent-composer")) &&
        Boolean(el.closest?.(MENTION_HOST_OR_POPUP_SEL) || isMentionPopup(el, true));
      if (
        cs &&
        (cs.display === "none" ||
          cs.visibility === "hidden" ||
          (cs.opacity === "0" && !allowSilentMentionOpacity))
      ) {
        return false;
      }
    } catch {
      /* ignore in test stubs */
    }
  }
  return checkVisible(el);
}

/**
 * Extract a clean, deduplicated connector label from a mention chip element,
 * handling Neon Island UI `[data-at-mention-chip="true"]` visually-hidden duplicate spans
 * (e.g. `@WebcodexWebcodex` -> `Webcodex`).
 */
export function extractConnectorChipLabel(chip: Element): string {
  const clean = (value: string | null | undefined) =>
    (value ?? "")
      .replace(/[\u200b-\u200d\ufeff]/g, "")
      .replace(/^@+/, "")
      .replace(/\s+/g, " ")
      .trim();

  const dedupe = (raw: string): string => {
    const s = clean(raw);
    if (!s) return "";
    // Collapse exact doubled string e.g. "WebcodexWebcodex" or "Gemini NotebookGemini Notebook"
    if (s.length >= 2 && s.length % 2 === 0) {
      const half = s.slice(0, s.length / 2);
      if (half.toLowerCase() === s.slice(s.length / 2).toLowerCase()) {
        return clean(half);
      }
    }
    // Collapse "@Webcodex @Webcodex" or "Webcodex @Webcodex"
    const m = s.match(/^(.+?)\s+@?\1$/i);
    if (m?.[1]) return clean(m[1]);
    return s;
  };

  const titleText = clean(
    chip.querySelector?.(".query-mention-chip-title, .inline-chip-label")?.textContent ??
      chip.getAttribute?.("data-doc-chip-title") ??
      chip.getAttribute?.("data-chip-raw-text"),
  );
  if (titleText) return titleText;

  // Walk childNodes skipping sr-only / visually-hidden duplicate spans when available.
  let visibleFromChildren = "";
  const childNodes = (chip as { childNodes?: ArrayLike<Node> }).childNodes;
  if (childNodes && childNodes.length > 0) {
    const chunks: string[] = [];
    const walk = (node: Node): void => {
      if (node.nodeType === 3) {
        const t = (node.textContent ?? "").trim();
        if (t) chunks.push(t);
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node as Element;
      const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : "";
      if (/\b(?:sr-only|cdk-visually-hidden|visually-hidden)\b/.test(cls)) return;
      for (const c of Array.from(el.childNodes ?? [])) walk(c);
    };
    for (const c of Array.from(childNodes)) walk(c);
    visibleFromChildren = dedupe(chunks.join(" "));
  }

  return (
    visibleFromChildren ||
    dedupe(chip.textContent ?? "") ||
    dedupe(chip.getAttribute?.("data-mention-name") ?? "") ||
    clean(chip.getAttribute?.("data-mention-tool-name"))
  );
}

/**
 * Determine whether a MutationObserver batch should trigger connector scanning/discovery.
 * Skips typing inside editors and unrelated composer mutations, while ALWAYS allowing
 * `#at-mentions-v2-panel` / mention popups even when mounted inside `[data-chat-composer-dock]`.
 */
export function hasRelevantConnectorMutation(
  records: Iterable<{ type?: string; target?: EventTarget | null; addedNodes?: Iterable<Node> | ArrayLike<Node> }>,
): boolean {
  for (const r of records) {
    const t = r.target as Element | null;
    if (t?.closest?.(MO_SKIP_EDITOR_SEL)) continue;
    if (t?.closest?.(MENTION_HOST_OR_POPUP_SEL) || t?.closest?.(MENTION_POPUP_SEL)) {
      return true;
    }
    const inMarkdownStream = Boolean(t?.closest?.(MO_MARKDOWN_STREAM_SEL));
    let sawStreamActionable = false;
    if (r.addedNodes) {
      const list = r.addedNodes as ArrayLike<Node>;
      const nodes: Iterable<Node> =
        typeof list.length === "number"
          ? {
              *[Symbol.iterator]() {
                for (let i = 0; i < list.length; i++) yield list[i];
              },
            }
          : (r.addedNodes as Iterable<Node>);
      for (const node of nodes) {
        if (!node || (node as { nodeType?: number }).nodeType !== 1) continue;
        const el = node as Element;
        if (
          el.matches?.(MENTION_HOST_OR_POPUP_SEL) ||
          el.matches?.(MENTION_POPUP_SEL) ||
          el.querySelector?.(MENTION_HOST_OR_POPUP_SEL)
        ) {
          return true;
        }
        if (
          inMarkdownStream &&
          (el.matches?.(CONNECTOR_STREAM_INTEREST_SEL) || el.querySelector?.(CONNECTOR_STREAM_INTEREST_SEL))
        ) {
          sawStreamActionable = true;
          break;
        }
      }
    }
    if (inMarkdownStream) {
      if (sawStreamActionable) return true;
      if (r.type === "attributes" && t?.matches?.("button, [role='button'], [role='checkbox'], input, [role='dialog'], [role='alertdialog']")) {
        return true;
      }
      continue;
    }
    if (t?.closest?.(MO_SKIP_COMPOSER_SEL)) continue;
    return true;
  }
  return false;
}

/** Merge newly discovered connector labels into an existing list, deduplicating case-insensitively. */
function isLexicalEditor(editor: Element): boolean {
  return editor.getAttribute?.("data-lexical-editor") === "true" || editor.hasAttribute?.("data-lexical-editor");
}

/**
 * Insert `"@"` into Gemini's composer to open the mention popup without corrupting
 * Island UI's Lexical editor DOM (`_keyToDOMMap`).
 */
export function insertMentionProbe(
  editor: HTMLElement,
  gemini?: Pick<GeminiApi, "setEditorText"> | null,
): void {
  if (typeof gemini?.setEditorText === "function") {
    gemini.setEditorText("@", false, { skipPaste: true });
    return;
  }
  editor.focus();
  if (isLexicalEditor(editor)) {
    try {
      const evt =
        typeof InputEvent !== "undefined"
          ? new InputEvent("beforeinput", {
              bubbles: true,
              cancelable: true,
              data: "@",
              inputType: "insertText",
            })
          : typeof Event !== "undefined"
            ? new Event("beforeinput", { bubbles: true, cancelable: true })
            : null;
      if (evt) editor.dispatchEvent(evt);
    } catch {
      /* ignore in minimal test DOM */
    }
    return;
  }
  document.execCommand?.("insertText", false, "@");
  if (!(editor.textContent ?? "").includes("@")) {
    editor.textContent = "@";
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, data: "@", inputType: "insertText" }));
  }
}

/**
 * Clear the temporary `"@"` probe from Gemini's composer without calling `execCommand("delete")`
 * or mutating `editor.textContent` directly on Island UI's Lexical editor.
 */
export function clearMentionProbe(
  editor: HTMLElement,
  gemini?: Pick<GeminiApi, "setEditorText"> | null,
): void {
  if (typeof gemini?.setEditorText === "function") {
    gemini.setEditorText("");
    return;
  }
  if (isLexicalEditor(editor)) {
    try {
      const range = document.createRange();
      range.selectNodeContents(editor);
      const sel = getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      const evt =
        typeof InputEvent !== "undefined"
          ? new InputEvent("beforeinput", {
              bubbles: true,
              cancelable: true,
              inputType: "deleteContentBackward",
            })
          : typeof Event !== "undefined"
            ? new Event("beforeinput", { bubbles: true, cancelable: true })
            : null;
      if (evt) editor.dispatchEvent(evt);
    } catch {
      /* ignore in minimal test DOM */
    }
    return;
  }
  document.execCommand?.("selectAll", false);
  document.execCommand?.("delete", false);
  if ((editor.textContent ?? "").trim() === "@") {
    editor.textContent = "";
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
  }
}

export function mergeDiscoveredConnectors(existing: readonly string[], incoming: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...existing, ...incoming]) {
    const clean = String(raw ?? "").replace(/^@+/, "").replace(/\s+/g, " ").trim();
    if (!clean || clean.length > 80) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

/** Check whether BetterMentions marked a mention row as hidden or unconnected via data-* attributes or legacy classes. */
export function isBetterMentionsExcludedRow(
  el:
    | {
        dataset?: { ggppBmHidden?: string; ggppBmUnconnected?: string; ggppBmMovedToTop?: string };
        getAttribute?: (name: string) => string | null;
        classList?: { contains?: (cls: string) => boolean };
      }
    | null
    | undefined,
): boolean {
  if (!el) return false;
  if (
    el.dataset?.ggppBmMovedToTop === "1" ||
    el.getAttribute?.("data-ggpp-bm-moved-to-top") === "1" ||
    !!el.classList?.contains?.("ggpp-bm-moved-to-top")
  ) {
    return false;
  }
  return (
    el.dataset?.ggppBmUnconnected === "1" ||
    el.dataset?.ggppBmHidden === "1" ||
    el.getAttribute?.("data-ggpp-bm-unconnected") === "1" ||
    el.getAttribute?.("data-ggpp-bm-hidden") === "1" ||
    !!el.classList?.contains?.("ggpp-bm-unconnected") ||
    !!el.classList?.contains?.("ggpp-bm-hidden")
  );
}

const MENTION_SEARCH_HINT_RE =
  /type to search for more|search for more|輸入文字即可搜尋更多|输入文字即可搜索更多/i;

export interface RelayDiscoveredConnectorsResult {
  connectors: string[];
  icons: Record<string, { light: string; dark?: string }>;
}

function unwrapRelayHost(el: any): any {
  if (!el) return null;
  try {
    const wrapped = el.wrappedJSObject;
    if (wrapped && (typeof wrapped === "object" || typeof wrapped === "function")) return wrapped;
  } catch {
    /* ignore Xray wrapper errors */
  }
  return el;
}

function extractRelayRecordSourceFromEnv(cand: any): { getRecordIDs: () => string[]; get: (id: string) => any } | null {
  if (!cand || typeof cand !== "object") return null;
  const env = typeof cand.getStore === "function" ? cand : cand.environment;
  if (!env || typeof env.getStore !== "function") return null;
  try {
    const src = env.getStore()?.getSource?.();
    if (src && typeof src.getRecordIDs === "function" && typeof src.get === "function") {
      return src;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function findRelayRecordSource(root: ParentNode | null | undefined): { getRecordIDs: () => string[]; get: (id: string) => any } | null {
  const doc = root ?? (typeof document !== "undefined" ? document : null);
  if (!doc || typeof doc.querySelector !== "function") return null;
  const seeds = [
    doc.querySelector("#at-mentions-v2-panel"),
    doc.querySelector("[data-chat-composer-dock]"),
    doc.querySelector("[data-test-id='bard-mode-menu-button'], [data-testid='bard-mode-menu-button']"),
    doc.querySelector("[data-chat-island-root]"),
  ].filter(Boolean) as Element[];

  const visited = new Set<any>();
  for (const seed of seeds) {
    const nodes = [seed, ...(typeof seed.querySelectorAll === "function" ? Array.from(seed.querySelectorAll("*")).slice(0, 16) : [])];
    for (const rawNode of nodes) {
      const host = unwrapRelayHost(rawNode);
      let fiber: any = null;
      try {
        for (const k of Object.keys(host)) {
          if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) {
            fiber = host[k];
            break;
          }
        }
      } catch {
        continue;
      }
      let cur = fiber;
      for (let d = 0; cur && d < 60; d++, cur = cur.return) {
        if (visited.has(cur)) break;
        visited.add(cur);
        const mp = cur.memoizedProps;
        if (mp && typeof mp === "object") {
          for (const cand of [mp, mp.environment, mp.relayEnvironment, mp.queryRef?.environment, mp.initialQueryRef?.environment, mp.value]) {
            const src = extractRelayRecordSourceFromEnv(cand);
            if (src) return src;
          }
        }
        let dep = cur.dependencies?.firstContext;
        for (let ci = 0; dep && ci < 12; ci++, dep = dep.next) {
          const src = extractRelayRecordSourceFromEnv(dep.memoizedValue);
          if (src) return src;
        }
      }
    }
  }
  return null;
}

/**
 * Read ALL enabled connectors across Gemini Neon Island's Chat & Task surfaces directly from the
 * Relay Store (`assistant_lamda_GetMentionableToolsResponse.enabledTools`), bypassing the `@` popup's
 * 6-item `"Type to search for more"` DOM truncation cap while strictly excluding `disabledTools`.
 */
export function extractEnabledConnectorsFromRelayStore(
  root: ParentNode | null | undefined = typeof document !== "undefined" ? document : null,
  relaySourceOverride?: { getRecordIDs?: () => string[]; get?: (id: string) => any } | null,
): RelayDiscoveredConnectorsResult {
  const source =
    relaySourceOverride &&
    typeof relaySourceOverride.getRecordIDs === "function" &&
    typeof relaySourceOverride.get === "function"
      ? (relaySourceOverride as { getRecordIDs: () => string[]; get: (id: string) => any })
      : findRelayRecordSource(root);
  if (!source) return { connectors: [], icons: {} };

  const found: string[] = [];
  const icons: Record<string, { light: string; dark?: string }> = {};
  try {
    const ids = source.getRecordIDs();
    for (const id of ids) {
      const rec = source.get(id);
      if (!rec || rec.__typename !== "assistant_lamda_GetMentionableToolsResponse") continue;
      const refs: unknown = rec.enabledTools?.__refs;
      if (!Array.isArray(refs)) continue;
      for (const refId of refs) {
        if (typeof refId !== "string") continue;
        const item = source.get(refId);
        if (!item || typeof item !== "object") continue;
        let label = typeof item.displayText === "string" ? item.displayText.trim() : "";
        if (!label) {
          const tmRef = item.toolMention?.__ref;
          const tm = typeof tmRef === "string" ? source.get(tmRef) : item.toolMention;
          if (typeof tm?.appName === "string" && tm.appName.trim()) {
            label = tm.appName.trim();
          }
        }
        const clean = label.replace(/^@+/, "").replace(/\s+/g, " ").trim();
        if (!clean || clean.length > 80) continue;
        found.push(clean);

        const light = typeof item.logoUri === "string" && /^https?:\/\//i.test(item.logoUri.trim()) ? item.logoUri.trim() : "";
        const dark =
          typeof item.logoUriDarkMode === "string" && /^https?:\/\//i.test(item.logoUriDarkMode.trim())
            ? item.logoUriDarkMode.trim()
            : undefined;
        if (light) {
          const key = clean.toLowerCase();
          if (!icons[key]) {
            icons[key] = dark ? { light, dark } : { light };
          }
        }
      }
    }
  } catch {
    /* ignore Relay traversal errors */
  }
  return { connectors: mergeDiscoveredConnectors([], found), icons };
}

/**
 * Inspect currently open `@` mention popups and return only installed/enabled connector names,
 * filtering out unconnected/uninstalled/disabled rows and sections.
 * `isTruncatedPopup` is true when Gemini caps the rendered DOM list (e.g. `#at-mentions-v2-panel`
 * with `"Type to search for more"`), signaling callers NOT to prune previously discovered connectors.
 */
export function extractInstalledConnectorsFromMentionPopups(
  root: ParentNode = document,
  checkVisible: (el: Element) => boolean = isVisible,
): { hasOpenConnectorsPopup: boolean; isTruncatedPopup: boolean; connectors: string[] } {
  if (!root || typeof root.querySelectorAll !== "function") {
    return { hasOpenConnectorsPopup: false, isTruncatedPopup: false, connectors: [] };
  }
  const found: string[] = [];
  let hasOpenConnectorsPopup = false;
  let isTruncatedPopup = false;
  const popups = Array.from(root.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL));
  for (const popup of popups) {
    if (!isOverlayElementVisible(popup, checkVisible) || !isMentionPopup(popup, false)) continue;
    if (
      popup.id === "at-mentions-v2-panel" ||
      popup.classList?.contains?.("at-mentions-v2-panel") ||
      Boolean(popup.closest?.("#at-mentions-v2-panel, .at-mentions-v2-panel, .at-mentions-menu-redesign-panel")) ||
      MENTION_SEARCH_HINT_RE.test(popup.textContent ?? "")
    ) {
      isTruncatedPopup = true;
    }
    const sections = collectPopupSections(popup);
    for (const sec of sections) {
      if (isUnconnectedSectionHeader(sec.sectionLabel)) continue;
      if (!CONNECTOR_SECTION_RE.test(sec.sectionKey) && !CONNECTOR_SECTION_RE.test(sec.sectionLabel)) continue;
      hasOpenConnectorsPopup = true;
      for (const item of sec.items) {
        if (item.fixedFooter) {
          if (MENTION_SEARCH_HINT_RE.test(item.label ?? "")) isTruncatedPopup = true;
          continue;
        }
        if (!item.label) continue;
        if (isBetterMentionsExcludedRow(item.el)) continue;
        if (isUnconnectedMentionRow(item.el)) continue;
        found.push(item.label);
      }
    }
  }
  return { hasOpenConnectorsPopup, isTruncatedPopup, connectors: mergeDiscoveredConnectors([], found) };
}

/**
 * Extract installed/enabled connector names from any currently open `@` mention popup (`Connectors` / `Extensions` section)
 * as well as `@mention` chips already rendered in the conversation.
 */
export function extractConnectorsFromDom(root: ParentNode = document): string[] {
  if (!root || typeof root.querySelectorAll !== "function") return [];
  const found: string[] = [];
  const popups = Array.from(root.querySelectorAll<HTMLElement>(MENTION_POPUP_SEL));
  for (const popup of popups) {
    if (!isMentionPopup(popup, false)) continue;
    const sections = collectPopupSections(popup);
    for (const sec of sections) {
      if (isUnconnectedSectionHeader(sec.sectionLabel)) continue;
      if (!CONNECTOR_SECTION_RE.test(sec.sectionKey) && !CONNECTOR_SECTION_RE.test(sec.sectionLabel)) continue;
      for (const item of sec.items) {
        if (item.fixedFooter || !item.label) continue;
        if (isBetterMentionsExcludedRow(item.el)) continue;
        if (isUnconnectedMentionRow(item.el)) continue;
        found.push(item.label);
      }
    }
  }
  const chips = Array.from(
    root.querySelectorAll<HTMLElement>(
      "[data-at-mention-chip], [data-mention-tool-name], .query-mention-chip, .ql-mention, span.mention[data-denotation-char='@'], .extension-mention, .inline-chip, [data-chip-raw-text], [data-doc-chip-title]",
    ),
  );
  for (const chip of chips) {
    if (chip.closest?.("[data-ggpp-silent-mask]")) continue;
    const text = extractConnectorChipLabel(chip);
    if (text && text.length <= 60) found.push(text);
  }
  return mergeDiscoveredConnectors([], found);
}

/** Check whether `text` matches any entry in the normalized allowlist. */
export function matchesAllowlist(text: string | null | undefined, allowlist: readonly string[]): string | null {
  if (!allowlist.length || !text) return null;
  const hay = text.replace(/\s+/g, " ").trim().toLowerCase();
  if (!hay) return null;
  for (const entry of allowlist) {
    if (hay.includes(entry)) return entry;
  }
  return null;
}

function buttonText(el: Element): string {
  return (el.textContent ?? el.getAttribute("aria-label") ?? "").replace(/\s+/g, " ").trim();
}

function isDisabled(el: Element): boolean {
  const html = el as HTMLButtonElement;
  return !!html.disabled || el.getAttribute("disabled") !== null || el.getAttribute("aria-disabled") === "true";
}

function innerCheckboxControl(el: Element): HTMLElement | null {
  const shadow = (el as HTMLElement & { shadowRoot?: ShadowRoot | null }).shadowRoot;
  if (shadow) {
    const inner = shadow.querySelector<HTMLElement>('input[type="checkbox"], [role="checkbox"], button');
    if (inner) return inner;
  }
  if (el.tagName === "INPUT" && el.getAttribute("type") === "checkbox") return el as HTMLElement;
  const nested = el.querySelector?.<HTMLElement>('input[type="checkbox"], [role="checkbox"]');
  if (nested) return nested;
  return el as HTMLElement;
}

function isCheckboxChecked(el: Element): boolean {
  const ctrl = innerCheckboxControl(el) as (HTMLInputElement & { selected?: boolean }) | null;
  if (ctrl) {
    if (typeof ctrl.checked === "boolean" && ctrl.checked) return true;
    if (typeof ctrl.selected === "boolean" && ctrl.selected) return true;
    if (ctrl.getAttribute?.("aria-checked") === "true") return true;
  }
  const host = el as HTMLElement & { checked?: boolean; selected?: boolean };
  if (typeof host.checked === "boolean" && host.checked) return true;
  if (typeof host.selected === "boolean" && host.selected) return true;
  if (el.getAttribute("aria-checked") === "true" || el.getAttribute("checked") !== null) return true;
  const cls = typeof host.className === "string" ? host.className : "";
  return /\bmat-mdc-checkbox-checked\b|\bmdc-checkbox--selected\b|\bis-checked\b/.test(cls);
}

/** Find the risk-acknowledgement checkbox inside an MCP dialog (including custom/Shadow DOM checkboxes). */
export function findDialogCheckbox(dialog: ParentNode): HTMLElement | null {
  if (!dialog || typeof dialog.querySelector !== "function") return null;
  const direct = dialog.querySelector<HTMLElement>(
    'input[type="checkbox"], [role="checkbox"], mat-checkbox, gem-checkbox, md-checkbox, mwc-checkbox',
  );
  if (direct) return direct;
  if (typeof dialog.querySelectorAll === "function") {
    for (const el of dialog.querySelectorAll<HTMLElement>("label, *")) {
      if (el.tagName.includes("CHECKBOX")) return el;
      if (el.tagName === "LABEL" && RISK_LABEL_RE.test(el.textContent ?? "")) return el;
    }
  }
  return null;
}

/** Click a checkbox reliably across native inputs, Angular Material mat-checkbox, and Shadow DOM checkboxes. */
export function toggleCheckbox(el: HTMLElement): void {
  const ctrl = innerCheckboxControl(el);
  if (ctrl && typeof ctrl.click === "function") {
    ctrl.click();
  } else if (typeof el.click === "function") {
    el.click();
  }
  if (!isCheckboxChecked(el) && ctrl !== el && typeof el.click === "function") {
    el.click();
  }
}

export interface ConnectorCardMatch {
  card: HTMLElement;
  button: HTMLElement;
  matched: string;
}

/**
 * Find an inline connector reconnect card (e.g. "Webcodex — Gemini can use this
 * app to help with your request [No thanks] [Continue]") matching `allowlist`.
 */
export function findConnectorContinueCard(
  root: ParentNode,
  allowlist: readonly string[],
  checkVisible: (el: Element) => boolean = isVisible,
): ConnectorCardMatch | null {
  if (!allowlist.length || !root || typeof root.querySelectorAll !== "function") return null;

  const buttons = root.querySelectorAll<HTMLElement>("button, [role='button']");
  for (const btn of buttons) {
    if (isDisabled(btn) || !CONTINUE_BTN_RE.test(buttonText(btn))) continue;
    if (!isOverlayElementVisible(btn, checkVisible)) continue;

    // Walk up a few levels to find the enclosing connector card (never the whole page).
    let cur: HTMLElement | null = btn.parentElement;
    for (let depth = 0; cur && depth < 10; depth++, cur = cur.parentElement) {
      if (cur.tagName === "BODY" || cur.tagName === "MAIN" || cur.tagName === "ARTICLE") break;
      const text = (cur.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 600) continue;
      if (!CONNECTOR_CARD_PROMPT_RE.test(text)) continue;

      // Confirm this card looks like the reconnect prompt (has a sibling No thanks/Cancel or <= 3 buttons).
      const cardButtons = [...cur.querySelectorAll<HTMLElement>("button, [role='button']")];
      const hasDismiss = cardButtons.some((b) => b !== btn && DISMISS_BTN_RE.test(buttonText(b)));
      if (!hasDismiss && cardButtons.length > 3) continue;

      const matched = matchesAllowlist(text, allowlist);
      if (matched) {
        return { card: cur, button: btn, matched };
      }
      break;
    }
  }
  return null;
}

export interface McpDialogAction {
  dialog: HTMLElement;
  kind: "check" | "connect" | "wait";
  target?: HTMLElement;
  matched?: string;
}

/**
 * Inspect visible dialogs for Gemini's "Connect this MCP server" confirmation
 * modal. Returns:
 * - `"check"` to tick the risk checkbox
 * - `"connect"` to click the enabled Connect button
 * - `"wait"` when an MCP dialog is currently open (preventing re-clicking the inline Continue card behind it!)
 */
export function findMcpDialogAction(
  root: ParentNode,
  allowlist: readonly string[],
  pendingConnector: { matched: string; at: number } | null,
  now = Date.now(),
  checkVisible: (el: Element) => boolean = isVisible,
): McpDialogAction | null {
  if (!allowlist.length || !root || typeof root.querySelectorAll !== "function") return null;

  const dialogs = root.querySelectorAll<HTMLElement>(
    '[role="dialog"], [role="alertdialog"], dialog[open], mat-dialog-container, .cdk-overlay-pane, .cdk-overlay-popover, [data-base-ui-portal], [data-floating-ui-portal]',
  );
  const handoffActive =
    pendingConnector && now - pendingConnector.at <= PENDING_HANDOFF_MS ? pendingConnector.matched : null;

  for (const dialog of dialogs) {
    if (!isOverlayElementVisible(dialog, checkVisible)) continue;
    const text = (dialog.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text || !MCP_DIALOG_RE.test(text)) continue;

    const matched = matchesAllowlist(text, allowlist) ?? handoffActive;
    if (!matched) return { dialog, kind: "wait" };

    const checkbox = findDialogCheckbox(dialog);
    if (checkbox && !isCheckboxChecked(checkbox)) {
      return { dialog, kind: "check", target: checkbox, matched };
    }

    const buttons = dialog.querySelectorAll<HTMLElement>("button, [role='button']");
    for (const btn of buttons) {
      if (!checkVisible(btn) || isDisabled(btn)) continue;
      if (CONNECT_BTN_RE.test(buttonText(btn))) {
        return { dialog, kind: "connect", target: btn, matched };
      }
    }
    return { dialog, kind: "wait", matched };
  }
  return null;
}

const PANEL_CSS = `
.ggpp-acc-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 4px;
}
.ggpp-acc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ggpp-acc-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.ggpp-acc-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.ggpp-acc-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid var(--ggpp-border-soft, #333537);
  background: var(--ggpp-surface, #282a2c);
  color: var(--ggpp-fg, #e3e3e3);
  font-size: 12px;
  line-height: 1.2;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.ggpp-acc-chip:hover {
  border-color: var(--ggpp-accent, #a8c7fa);
  background: color-mix(in srgb, var(--ggpp-accent, #a8c7fa) 12%, var(--ggpp-surface, #282a2c));
}
.ggpp-acc-chip.is-added {
  border-color: color-mix(in srgb, var(--ggpp-accent, #a8c7fa) 60%, transparent);
  background: color-mix(in srgb, var(--ggpp-accent, #a8c7fa) 18%, transparent);
  color: var(--ggpp-accent, #a8c7fa);
}
.ggpp-acc-chip svg {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}
.ggpp-acc-hint {
  font-size: 12px;
  color: var(--ggpp-fg-3, #8e918f);
  line-height: 1.4;
}
`;

export default definePlugin({
  id: "autoConnectConnector",
  name: "AutoConnectConnector",
  description:
    "Auto-reconnect selected connectors when Gemini pauses to confirm a connection.",
  tags: ["Messages", "Chats"],
  icon: I.link,
  enabledByDefault: false,
  liveSettings: true,
  updated: "2026-12-13",
  settings: {
    connectors: {
      type: "list",
      label: "Connectors to auto-connect",
      description:
        "Connector names or MCP server URLs/hosts to reconnect automatically (one per row, e.g. Webcodex).",
      placeholder: "Webcodex or server URL",
      default: [] as string[],
    },
    autoAcceptDialog: {
      type: "boolean",
      label: "Auto-confirm MCP connection dialog",
      description:
        "Automatically check the risk acknowledgement and click Connect in the 'Connect this MCP server' dialog for listed connectors.",
      default: true,
    },
  },
  async start(ctx) {
    ctx.css(PANEL_CSS);
    let allowlist = parseConnectorAllowlist(ctx.settings.connectors);
    let autoAcceptDialog = ctx.settings.autoAcceptDialog !== false;
    let discovered: string[] = mergeDiscoveredConnectors([], await ctx.data.get<string[]>("discovered", []));
    let pendingHandoff: { matched: string; at: number } | null = null;
    const clickedAt = new WeakMap<Element, number>();
    let scanTimer: ReturnType<typeof setTimeout> | undefined;
    let panelRender: (() => void) | null = null;

    const canClick = (el: Element, cooldownMs: number, now: number) => {
      const prev = clickedAt.get(el) ?? 0;
      return now - prev >= cooldownMs;
    };

    const recordDiscovered = (names: readonly string[], replaceFromPopup = false) => {
      if (!names.length) return false;
      const merged = replaceFromPopup
        ? mergeDiscoveredConnectors(coerceListSetting(ctx.settings.connectors), names)
        : mergeDiscoveredConnectors(discovered, names);
      if (merged.length === discovered.length && merged.every((v, i) => v === discovered[i])) return false;
      discovered = merged;
      void ctx.data.set("discovered", discovered);
      panelRender?.();
      return true;
    };

    const syncDiscoveredFromDom = () => {
      const relaySnap = extractEnabledConnectorsFromRelayStore(document);
      if (relaySnap.connectors.length > 0) {
        recordDiscovered(relaySnap.connectors, false);
      }
      const gemini = ctx.tryUse<GeminiApi>("gemini");
      const editorText = (gemini?.editorText?.() ?? "").trim();
      const isFiltering = /(?:^|\s)@[^\s@]+$/.test(editorText);
      const popupSnap = extractInstalledConnectorsFromMentionPopups(document);
      if (popupSnap.hasOpenConnectorsPopup && popupSnap.connectors.length > 0 && !isFiltering) {
        recordDiscovered(popupSnap.connectors, !popupSnap.isTruncatedPopup && relaySnap.connectors.length === 0);
        return mergeDiscoveredConnectors(relaySnap.connectors, popupSnap.connectors);
      }
      const domFound = extractConnectorsFromDom(document);
      if (domFound.length) recordDiscovered(domFound, false);
      return mergeDiscoveredConnectors(relaySnap.connectors, domFound);
    };

    const toggleConnector = (name: string) => {
      const current = coerceListSetting(ctx.settings.connectors);
      const lower = name.trim().toLowerCase();
      const exists = current.some((x) => x.trim().toLowerCase() === lower);
      const next = exists ? current.filter((x) => x.trim().toLowerCase() !== lower) : [...current, name];
      ctx.setSetting("connectors", next);
    };

    const probeConnectorsViaComposer = async (): Promise<number> => {
      const immediate = extractConnectorsFromDom(document);
      recordDiscovered(immediate);
      const gemini = ctx.tryUse<GeminiApi>("gemini");
      const editor = gemini?.editor?.();
      if (!editor) return immediate.length;
      const beforeText = (gemini?.editorText?.() ?? editor.textContent ?? "").trim();
      // Never disturb an active user draft, staged attachment, or staged native quote; only probe when composer is completely empty.
      const comp = gemini?.composer?.() ?? editor;
      if (beforeText.length > 0 || composerHasStagedAttachments(comp) || composerHasQuoteBanner(comp)) {
        return immediate.length;
      }

      const wasEditorFocused = Boolean(
        document.activeElement && (document.activeElement === editor || editor.contains(document.activeElement)),
      );
      const endSilent = gemini?.beginSilentComposer?.("probe");
      try {
        insertMentionProbe(editor, gemini);
        await new Promise<void>((r) => ctx.setTimeout(r, 360));
        const after = extractConnectorsFromDom(document);
        recordDiscovered(after);
        editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        clearMentionProbe(editor, gemini);
        let retriedClear = false;
        for (let step = 0; step < 8; step++) {
          await new Promise<void>((r) => ctx.setTimeout(r, 40));
          const left = (gemini?.editorText?.() ?? editor.textContent ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").trim();
          if (!left) break;
          if (!retriedClear && step >= 2) {
            retriedClear = true;
            clearMentionProbe(editor, gemini);
          }
        }
        if (wasEditorFocused) {
          try {
            editor.focus({ preventScroll: true });
          } catch {
            editor.focus?.();
          }
        } else {
          editor.blur?.();
        }
        return after.length;
      } catch {
        return immediate.length;
      } finally {
        endSilent?.();
      }
    };

    ctx.provide("autoConnectConnector", { getDiscovered: () => [...discovered] });

    ctx.provide("panel:autoConnectConnector", (el: HTMLElement) => {
      const ui = ctx.tryUse<UiApi>("ui");
      let scanning = false;

      const render = () => {
        const currentLower = new Set(parseConnectorAllowlist(ctx.settings.connectors));
        const unadded = discovered.filter((name) => !currentLower.has(name.toLowerCase()));

        const scanBtn = ui
          ? ui.button(
              scanning ? "Scanning…" : "Scan connectors",
              () => {
                if (scanning) return;
                scanning = true;
                render();
                void probeConnectorsViaComposer().finally(() => {
                  scanning = false;
                  render();
                });
              },
              "ghost",
            )
          : h(
              "button",
              {
                type: "button",
                class: "ggpp-acc-chip",
                onclick: () => {
                  if (scanning) return;
                  scanning = true;
                  render();
                  void probeConnectorsViaComposer().finally(() => {
                    scanning = false;
                    render();
                  });
                },
              },
              scanning ? "Scanning…" : "Scan connectors",
            );

        const headActions = h("div", { class: "ggpp-acc-head-actions" }, scanBtn);
        if (unadded.length > 0) {
          const addAllFn = () => {
            const current = coerceListSetting(ctx.settings.connectors);
            ctx.setSetting("connectors", mergeDiscoveredConnectors(current, unadded));
          };
          headActions.append(
            ui
              ? ui.button(`Add all (${unadded.length})`, addAllFn, "ghost")
              : h("button", { type: "button", class: "ggpp-acc-chip", onclick: addAllFn }, `Add all (${unadded.length})`),
          );
        }

        const body = discovered.length
          ? h(
              "div",
              { class: "ggpp-acc-chips" },
              ...discovered.map((name) => {
                const added = currentLower.has(name.toLowerCase());
                const chipLabel = added ? `Remove ${name}` : `Add ${name}`;
                return h(
                  "button",
                  {
                    type: "button",
                    class: `ggpp-acc-chip${added ? " is-added" : ""}`,
                    "data-ggpp-tooltip": chipLabel,
                    "data-ggpp-tooltip-pos": "above",
                    "aria-label": chipLabel,
                    onclick: () => toggleConnector(name),
                  },
                  icon(added ? I.check : I.plus, 12),
                  name,
                );
              }),
            )
          : h(
              "div",
              { class: "ggpp-acc-hint" },
              "Click “Scan connectors” (when composer is empty) or type @ once in Gemini to auto-detect your connectors.",
            );

        el.replaceChildren(
          h(
            "div",
            { class: "ggpp-acc-panel" },
            h(
              "div",
              { class: "ggpp-acc-head" },
              h("div", { class: "ggpp-section-label" }, "Detected connectors"),
              headActions,
            ),
            body,
          ),
        );
      };

      panelRender = render;
      // Passive immediate scan of any already-open @ popup or conversation chips when opening settings.
      syncDiscoveredFromDom();
      render();
    });

    const runScan = () => {
      // Passively harvest connector names whenever Gemini's @ mention popup is open.
      syncDiscoveredFromDom();
      if (!allowlist.length) return;
      const now = Date.now();

      if (pendingHandoff && now - pendingHandoff.at > PENDING_HANDOFF_MS) {
        pendingHandoff = null;
      }

      const dialogAction = findMcpDialogAction(document, allowlist, pendingHandoff, now);
      if (dialogAction) {
        if (autoAcceptDialog && dialogAction.target) {
          const cooldown = dialogAction.kind === "check" ? CHECKBOX_COOLDOWN_MS : CONNECT_CLICK_COOLDOWN_MS;
          if (canClick(dialogAction.target, cooldown, now)) {
            clickedAt.set(dialogAction.target, now);
            if (dialogAction.kind === "check") {
              toggleCheckbox(dialogAction.target);
              schedule(120);
            } else {
              dialogAction.target.click();
              pendingHandoff = null;
            }
          }
        }
        // Never click the inline Continue card behind an already-open MCP dialog.
        return;
      }

      const card = findConnectorContinueCard(document, allowlist);
      if (card && canClick(card.button, CARD_CLICK_COOLDOWN_MS, now)) {
        clickedAt.set(card.button, now);
        pendingHandoff = { matched: card.matched, at: now };
        card.button.click();
        if (autoAcceptDialog) schedule(250);
      }
    };

    const schedule = (delayMs = 150) => {
      clearTimeout(scanTimer);
      scanTimer = setTimeout(runScan, delayMs);
    };

    const mo = new MutationObserver((records) => {
      if (hasRelevantConnectorMutation(records)) schedule(150);
    });
    const accRoot = document.body ?? document.documentElement ?? document;
    if (accRoot) {
      mo.observe(accRoot, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "aria-disabled", "aria-checked", "class"] });
    }

    ctx.on("settings:autoConnectConnector", () => {
      allowlist = parseConnectorAllowlist(ctx.settings.connectors);
      autoAcceptDialog = ctx.settings.autoAcceptDialog !== false;
      panelRender?.();
      if (allowlist.length) schedule(50);
    });

    ctx.on("data:changed", ({ key, value }: { key: string; value: unknown }) => {
      if (key === "autoConnectConnector:discovered" && Array.isArray(value)) {
        discovered = mergeDiscoveredConnectors([], value.map(String));
        panelRender?.();
      }
    });

    runScan();

    ctx.cleanup(() => {
      mo.disconnect();
      clearTimeout(scanTimer);
      pendingHandoff = null;
      panelRender = null;
    });
  },
});
