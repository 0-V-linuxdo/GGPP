/**
 * Gemini's rest-break modal: <digital-wellbeing-nudge>.
 * The template hardcodes mat-icon fontIcon="hourglass_empty" and button.dismiss-button.
 * title / body / button label (qka) are server copy with English fallbacks, so the
 * same element covers zh and other locales without matching those strings.
 */

const HOST_TAG = "DIGITAL-WELLBEING-NUDGE";
const GGPP_UI = "#ggpp-layer, #ggpp-settings, .ggpp-modal, .ggpp-ct, .ggpp-settings";
const HOURGLASS = "hourglass_empty";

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
  const icon = (el.getAttribute("fonticon") || el.getAttribute("fontIcon") || "").toLowerCase();
  return icon === HOURGLASS;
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

/** Dismiss control inside a live break nudge, or null when the host is not that dialog. */
export function findBreakDismissButton(root: ParentNode = document): HTMLElement | null {
  for (const host of hostsIn(root)) {
    if (inGgppUi(host)) continue;
    let icon = false;
    let button: HTMLElement | null = null;
    for (const el of nodesWithin(host)) {
      if (!icon && isHourglass(el)) icon = true;
      if (
        !button &&
        String(el.tagName || "").toUpperCase() === "BUTTON" &&
        hasClass(el, "dismiss-button") &&
        !isDisabled(el) &&
        !inGgppUi(el)
      ) {
        button = el as HTMLElement;
      }
    }
    if (icon && button) return button;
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
