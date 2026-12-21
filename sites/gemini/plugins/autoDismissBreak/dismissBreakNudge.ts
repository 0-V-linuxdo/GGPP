/**
 * Gemini's rest-break modal: <digital-wellbeing-nudge>.
 * The template hardcodes mat-icon fontIcon="hourglass_empty" and button.dismiss-button.
 * title / body / button label (qka) are server copy with English fallbacks, so the
 * same element covers zh and other locales without matching those strings.
 */

const HOST_TAG = "DIGITAL-WELLBEING-NUDGE";
const GGPP_UI = "#ggpp-layer, #ggpp-settings, .ggpp-modal, .ggpp-ct, .ggpp-settings";
const MESSAGE_CONTENT_SEL =
  "model-response, user-query, [data-test-id='model-response'], [data-testid='model-response'], [data-test-id='user-query'], [data-testid='user-query']";
const HOURGLASS_RE = /^(?:hourglass_empty|hourglass_top|hourglass_bottom|hourglass)$/i;
const DIALOG_HOST_SEL = '[role="dialog"], [role="alertdialog"], dialog, mat-dialog-container, .cdk-overlay-pane, .cdk-overlay-popover, [data-base-ui-portal], [data-floating-ui-portal]';
const BREAK_COPY_RE =
  /try a short break|you['’]?ve been chatting with gemini for a while|take breaks when you['’]?re talking to an ai|试试休息一下|試試休息一下|稍作休息|短暫休息|短暂休息|休息一下|已经和\s*gemini\s*聊了一段时间|已經和\s*gemini\s*聊了一陣子/i;
const DISMISS_BTN_LABEL_RE = /^(?:got it|知道了|我知道了|好的|確定|确定|瞭解了|了解了|了解|明白|ok)$/i;

function classTokens(el: Element): string[] {
  const raw = (el as HTMLElement).className;
  return String(typeof raw === "string" ? raw : "").split(/\s+/).filter(Boolean);
}

function hasClass(el: Element, name: string): boolean {
  const list = (el as HTMLElement).classList;
  if (list && typeof list.contains === "function") {
    try {
      return list.contains(name);
    } catch {}
  }
  return classTokens(el).includes(name);
}

function inGgppUi(el: Element): boolean {
  try {
    return !!el.closest(GGPP_UI);
  } catch {
    return false;
  }
}

function isDisabled(el: Element): boolean {
  const btn = el as HTMLButtonElement;
  if (typeof btn.disabled === "boolean" && btn.disabled) return true;
  if (el.getAttribute("aria-disabled") === "true") return true;
  return el.hasAttribute("disabled");
}

function isHourglass(el: Element): boolean {
  if (hasClass(el, "digital-wellbeing-nudge-icon")) return true;
  const icon = (
    el.getAttribute("fonticon") ||
    el.getAttribute("fontIcon") ||
    el.getAttribute("data-mat-icon-name") ||
    ""
  ).trim();
  if (HOURGLASS_RE.test(icon)) return true;
  if (
    el.getAttribute("aria-hidden") === "true" ||
    hasClass(el, "lumi-symbols") ||
    hasClass(el, "google-symbols") ||
    hasClass(el, "material-symbols-outlined") ||
    hasClass(el, "material-symbols-rounded")
  ) {
    return HOURGLASS_RE.test((el.textContent || "").trim());
  }
  return false;
}

function inMessageContent(el: Element): boolean {
  try {
    return !!el.closest(MESSAGE_CONTENT_SEL);
  } catch {
    return false;
  }
}

function buttonLabel(el: Element): string {
  let rawText = el.textContent || "";
  if (
    typeof el.cloneNode === "function" &&
    typeof el.querySelector === "function" &&
    el.querySelector("mat-icon, gem-icon, svg, [aria-hidden='true'], [style*='font-variation-settings'], .lumi-symbols, .google-symbols, .material-symbols-outlined, .material-symbols-rounded")
  ) {
    const clone = el.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll?.(
        "mat-icon, gem-icon, svg, [aria-hidden='true'], [style*='font-variation-settings'], .lumi-symbols, .google-symbols, .material-symbols-outlined, .material-symbols-rounded",
      )
      .forEach((n) => n.remove());
    rawText = clone.textContent || "";
  }
  return ((rawText || el.getAttribute("aria-label") || el.getAttribute("text") || "") as string)
    .replace(/\s+/g, " ")
    .trim();
}

function hostText(el: Element): string {
  const direct = (el.textContent || "").replace(/\s+/g, " ").trim();
  if (direct) return direct;
  return nodesWithin(el)
    .map((n) => n.getAttribute("text") || "")
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function nodesWithin(root: Element): Element[] {
  try {
    return [root, ...root.querySelectorAll("*")];
  } catch {
    return [root];
  }
}

function hostsIn(root: ParentNode): Element[] {
  const found: Element[] = [];
  try {
    found.push(...root.querySelectorAll("digital-wellbeing-nudge"));
  } catch {}
  const self = root as Element;
  if (self && String(self.tagName || "").toUpperCase() === HOST_TAG) found.unshift(self);
  return found;
}

function findDismissButtonInHost(host: Element, allowLabelFallback: boolean): HTMLElement | null {
  let labelFallback: HTMLElement | null = null;
  for (const el of nodesWithin(host)) {
    if (String(el.tagName || "").toUpperCase() !== "BUTTON") continue;
    if (isDisabled(el) || inGgppUi(el) || inMessageContent(el)) continue;
    if (hasClass(el, "dismiss-button")) return el as HTMLElement;
    if (allowLabelFallback && !labelFallback && DISMISS_BTN_LABEL_RE.test(buttonLabel(el))) {
      labelFallback = el as HTMLElement;
    }
  }
  return labelFallback;
}

function dialogHostsIn(root: ParentNode): Element[] {
  const found: Element[] = [];
  for (const sel of DIALOG_HOST_SEL.split(",").map((s) => s.trim())) {
    try {
      for (const el of root.querySelectorAll(sel)) {
        if (!found.includes(el)) found.push(el);
      }
    } catch {}
  }
  return found;
}

/** Dismiss control inside a live break nudge, or null when the host is not that dialog. */
export function findBreakDismissButton(root: ParentNode = document): HTMLElement | null {
  for (const host of hostsIn(root)) {
    if (inGgppUi(host) || inMessageContent(host)) continue;
    let icon = false;
    for (const el of nodesWithin(host)) {
      if (isHourglass(el)) {
        icon = true;
        break;
      }
    }
    if (!icon) continue;
    const button = findDismissButtonInHost(host, true);
    if (button) return button;
  }

  // Fallback: Gemini may render the break reminder inside a generic mat-dialog-container / [role="dialog"]
  // without the <digital-wellbeing-nudge> custom tag or .dismiss-button class.
  for (const dialog of dialogHostsIn(root)) {
    if (inGgppUi(dialog) || inMessageContent(dialog)) continue;
    const text = hostText(dialog);
    if (!BREAK_COPY_RE.test(text)) continue;
    const button = findDismissButtonInHost(dialog, true);
    if (button) return button;
  }
  return null;
}

const clicked = new WeakSet<Element>();

/** Click the nudge's own dismiss button. Other dialogs, including ones that say Got it, are left alone. */
export function clickBreakNudge(root: ParentNode = document): boolean {
  const target = findBreakDismissButton(root);
  if (!target || clicked.has(target)) return false;
  clicked.add(target);
  try {
    target.click();
    return true;
  } catch {
    clicked.delete(target);
    return false;
  }
}
