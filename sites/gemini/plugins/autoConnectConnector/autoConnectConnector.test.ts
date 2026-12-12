import { describe, expect, test } from "bun:test";
import {
  findConnectorContinueCard,
  findMcpDialogAction,
  matchesAllowlist,
  parseConnectorAllowlist,
  PENDING_HANDOFF_MS,
} from "./index";

interface StubEl {
  tagName: string;
  className: string;
  textContent: string;
  disabled?: boolean;
  checked?: boolean;
  attrs: Record<string, string>;
  parentElement: StubEl | null;
  children: StubEl[];
  getAttribute: (k: string) => string | null;
  querySelector: (sel: string) => StubEl | null;
  querySelectorAll: (sel: string) => StubEl[];
}

function makeStub(
  tagName: string,
  opts: {
    text?: string;
    className?: string;
    attrs?: Record<string, string>;
    disabled?: boolean;
    checked?: boolean;
    children?: StubEl[];
  } = {},
): StubEl {
  const el: StubEl = {
    tagName: tagName.toUpperCase(),
    className: opts.className ?? "",
    textContent: opts.text ?? "",
    disabled: opts.disabled,
    checked: opts.checked,
    attrs: opts.attrs ?? {},
    parentElement: null,
    children: [],
    getAttribute(k: string) {
      return el.attrs[k] ?? null;
    },
    querySelector(sel: string) {
      return el.querySelectorAll(sel)[0] ?? null;
    },
    querySelectorAll(sel: string) {
      const out: StubEl[] = [];
      const match = (n: StubEl) => {
        if (sel.includes("button") && (n.tagName === "BUTTON" || n.attrs.role === "button")) return true;
        if (sel.includes('type="checkbox"') && n.tagName === "INPUT" && n.attrs.type === "checkbox") return true;
        if (sel.includes('role="checkbox"') && n.attrs.role === "checkbox") return true;
        if (sel.includes("mat-checkbox") && n.tagName === "MAT-CHECKBOX") return true;
        if (sel.includes('role="dialog"') && n.attrs.role === "dialog") return true;
        if (sel.includes("mat-dialog-container") && n.tagName === "MAT-DIALOG-CONTAINER") return true;
        return false;
      };
      const walk = (node: StubEl) => {
        for (const child of node.children) {
          if (match(child)) out.push(child);
          walk(child);
        }
      };
      walk(el);
      return out;
    },
  };
  for (const child of opts.children ?? []) {
    child.parentElement = el;
    el.children.push(child);
  }
  if (!opts.text && el.children.length > 0) {
    Object.defineProperty(el, "textContent", {
      get() {
        return el.children.map((c) => c.textContent).join(" ");
      },
    });
  }
  return el;
}

const alwaysVisible = () => true;

describe("autoConnectConnector helpers", () => {
  test("parseConnectorAllowlist normalizes strings and lists", () => {
    expect(parseConnectorAllowlist(["  Webcodex ", "", "https://macbook-pro.tail536f7a.ts.net:8443/mcp"])).toEqual([
      "webcodex",
      "https://macbook-pro.tail536f7a.ts.net:8443/mcp",
    ]);
    expect(parseConnectorAllowlist([])).toEqual([]);
  });

  test("matchesAllowlist is case-insensitive and ignores empty allowlists", () => {
    expect(matchesAllowlist("Webcodex Gemini can use this app", ["webcodex"])).toBe("webcodex");
    expect(matchesAllowlist("OtherApp Gemini can use this app", ["webcodex"])).toBeNull();
    expect(matchesAllowlist("Webcodex", [])).toBeNull();
  });

  test("findConnectorContinueCard matches allowlisted inline reconnect card and skips others", () => {
    const noThanks = makeStub("button", { text: "No thanks" });
    const cont = makeStub("button", { text: "Continue" });
    const title = makeStub("div", { text: "Webcodex" });
    const subtitle = makeStub("div", { text: "Gemini can use this app to help with your request" });
    const card = makeStub("div", { children: [title, subtitle, noThanks, cont] });
    const root = makeStub("div", { children: [card] });

    const hit = findConnectorContinueCard(root as unknown as ParentNode, ["webcodex"], alwaysVisible);
    expect(hit).not.toBeNull();
    expect(hit?.button).toBe(cont as unknown as HTMLElement);
    expect(hit?.matched).toBe("webcodex");

    // Unlisted connector is never auto-clicked.
    const miss = findConnectorContinueCard(root as unknown as ParentNode, ["notion"], alwaysVisible);
    expect(miss).toBeNull();
  });

  test("findMcpDialogAction checks risk box first, then clicks Connect once enabled", () => {
    const heading = makeStub("h2", { text: "Connect this MCP server" });
    const url = makeStub("div", { text: "https://macbook-pro.tail536f7a.ts.net:8443/mcp" });
    const checkbox = makeStub("input", { attrs: { type: "checkbox" }, checked: false });
    const cancelBtn = makeStub("button", { text: "Cancel" });
    const connectBtn = makeStub("button", { text: "Connect", disabled: true });
    const dialog = makeStub("div", {
      attrs: { role: "dialog" },
      children: [heading, url, checkbox, cancelBtn, connectBtn],
    });
    const root = makeStub("div", { children: [dialog] });

    // Authorized via Step-1 pending handoff even when user only listed friendly name "webcodex".
    const now = 100_000;
    const step1 = findMcpDialogAction(
      root as unknown as ParentNode,
      ["webcodex"],
      { matched: "webcodex", at: now - 500 },
      now,
      alwaysVisible,
    );
    expect(step1?.kind).toBe("check");
    expect(step1?.target).toBe(checkbox as unknown as HTMLElement);

    // After checkbox is checked and Connect becomes enabled:
    checkbox.checked = true;
    connectBtn.disabled = false;
    const step2 = findMcpDialogAction(
      root as unknown as ParentNode,
      ["webcodex"],
      { matched: "webcodex", at: now - 500 },
      now,
      alwaysVisible,
    );
    expect(step2?.kind).toBe("connect");
    expect(step2?.target).toBe(connectBtn as unknown as HTMLElement);

    // Expired handoff + non-matching URL is not auto-confirmed.
    const expired = findMcpDialogAction(
      root as unknown as ParentNode,
      ["webcodex"],
      { matched: "webcodex", at: now - PENDING_HANDOFF_MS - 1 },
      now,
      alwaysVisible,
    );
    expect(expired).toBeNull();

    // Direct URL/host match works even without Step-1 handoff.
    const direct = findMcpDialogAction(
      root as unknown as ParentNode,
      ["macbook-pro.tail536f7a.ts.net"],
      null,
      now,
      alwaysVisible,
    );
    expect(direct?.kind).toBe("connect");
  });
});
