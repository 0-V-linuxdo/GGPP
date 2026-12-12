import { definePlugin } from "../../shims/types";
import { coerceListSetting } from "../../runtime";
import { isVisible } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";

/**
 * Automatically reconnect user-specified MCP connectors / custom apps when
 * Gemini disconnects mid-task and shows the inline "Continue" prompt or the
 * "Connect this MCP server" confirmation dialog.
 */

export const CONNECTOR_CARD_PROMPT_RE =
  /gemini can use this app to help with your request|use this app to help|gemini\s*可以使用此应用|使用此应用来协助/i;

export const MCP_DIALOG_RE =
  /connect this mcp server|model context protocol\s*\(mcp\)|连接此\s*mcp\s*服务器/i;

const CONTINUE_BTN_RE = /^(?:continue|connect|reconnect|继续|连接|重新连接)$/i;
const DISMISS_BTN_RE = /^(?:no thanks|cancel|dismiss|不用了|取消)$/i;
const CONNECT_BTN_RE = /^(?:connect|连接)$/i;
const RISK_LABEL_RE = /understand and accept|security and privacy risks|了解并接受|安全与隐私风险|安全及隐私风险/i;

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
    if (isDisabled(btn) || !checkVisible(btn)) continue;
    if (!CONTINUE_BTN_RE.test(buttonText(btn))) continue;

    // Walk up a few levels to find the enclosing connector card (never the whole page).
    let cur: HTMLElement | null = btn.parentElement;
    for (let depth = 0; cur && depth < 7; depth++, cur = cur.parentElement) {
      if (cur.tagName === "BODY" || cur.tagName === "MAIN") break;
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
    '[role="dialog"], mat-dialog-container, .cdk-overlay-pane',
  );
  const handoffActive =
    pendingConnector && now - pendingConnector.at <= PENDING_HANDOFF_MS ? pendingConnector.matched : null;

  for (const dialog of dialogs) {
    if (!checkVisible(dialog)) continue;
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

export default definePlugin({
  id: "autoConnectConnector",
  name: "AutoConnectConnector",
  description:
    "Automatically reconnect specified MCP connectors / custom apps when Gemini pauses a task and prompts to continue or confirm connection.",
  tags: ["Chat", "Tools"],
  icon: I.link,
  enabledByDefault: false,
  liveSettings: true,
  updated: "2026-12-12",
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
  start(ctx) {
    let allowlist = parseConnectorAllowlist(ctx.settings.connectors);
    let autoAcceptDialog = ctx.settings.autoAcceptDialog !== false;
    let pendingHandoff: { matched: string; at: number } | null = null;
    const clickedAt = new WeakMap<Element, number>();
    let scanTimer: ReturnType<typeof setTimeout> | undefined;

    const canClick = (el: Element, cooldownMs: number, now: number) => {
      const prev = clickedAt.get(el) ?? 0;
      return now - prev >= cooldownMs;
    };

    const runScan = () => {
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

    const mo = new MutationObserver(() => {
      if (allowlist.length) schedule(150);
    });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled", "aria-disabled", "aria-checked", "class"] });

    ctx.on("settings:autoConnectConnector", () => {
      allowlist = parseConnectorAllowlist(ctx.settings.connectors);
      autoAcceptDialog = ctx.settings.autoAcceptDialog !== false;
      if (allowlist.length) schedule(50);
    });

    if (allowlist.length) runScan();

    ctx.cleanup(() => {
      mo.disconnect();
      clearTimeout(scanTimer);
      pendingHandoff = null;
    });
  },
});
