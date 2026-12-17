import { describe, expect, test } from "bun:test";
import {
  clearMentionProbe,
  findConnectorContinueCard,
  findMcpDialogAction,
  insertMentionProbe,
  matchesAllowlist,
  mergeDiscoveredConnectors,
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
        if (sel.includes("gem-checkbox") && n.tagName === "GEM-CHECKBOX") return true;
        if (sel.includes("md-checkbox") && n.tagName === "MD-CHECKBOX") return true;
        if (sel.includes("mwc-checkbox") && n.tagName === "MWC-CHECKBOX") return true;
        if (sel.includes("*")) return true;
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

    // Expired handoff + non-matching URL returns "wait" (never auto-confirms, and blocks re-clicking Continue behind the open modal).
    const expired = findMcpDialogAction(
      root as unknown as ParentNode,
      ["webcodex"],
      { matched: "webcodex", at: now - PENDING_HANDOFF_MS - 1 },
      now,
      alwaysVisible,
    );
    expect(expired?.kind).toBe("wait");
    expect(expired?.target).toBeUndefined();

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

  test("findMcpDialogAction detects custom Shadow DOM checkbox (gem-checkbox/md-checkbox) and waits while Connect is disabled", () => {
    const innerInput = makeStub("input", { attrs: { type: "checkbox" }, checked: false });
    const gemCheckbox = makeStub("gem-checkbox", {});
    (gemCheckbox as unknown as { shadowRoot: unknown }).shadowRoot = {
      querySelector: (sel: string) => (sel.includes('type="checkbox"') ? innerInput : null),
    };
    const heading = makeStub("h2", { text: "Connect this MCP server" });
    const url = makeStub("div", { text: "https://macbook-pro.tail536f7a.ts.net:8443/mcp" });
    const connectBtn = makeStub("button", { text: "Connect", disabled: true });
    const dialog = makeStub("div", {
      attrs: { role: "dialog" },
      children: [heading, url, gemCheckbox, connectBtn],
    });
    const root = makeStub("div", { children: [dialog] });

    const step1 = findMcpDialogAction(root as unknown as ParentNode, ["macbook-pro.tail536f7a.ts.net"], null, 1000, alwaysVisible);
    expect(step1?.kind).toBe("check");
    expect(step1?.target).toBe(gemCheckbox as unknown as HTMLElement);

    // Checked, but Connect still disabled briefly -> returns "wait" so Continue card behind modal is never re-clicked.
    innerInput.checked = true;
    const waiting = findMcpDialogAction(root as unknown as ParentNode, ["macbook-pro.tail536f7a.ts.net"], null, 1000, alwaysVisible);
    expect(waiting?.kind).toBe("wait");
  });

  test("mergeDiscoveredConnectors strips @ prefixes and deduplicates case-insensitively", () => {
    expect(
      mergeDiscoveredConnectors(["Webcodex", "Tabbit MCP"], ["@webcodex", "  Helium DevTools  ", "Macbook RDC", ""]),
    ).toEqual(["Webcodex", "Tabbit MCP", "Helium DevTools", "Macbook RDC"]);
  });

  test("insertMentionProbe and clearMentionProbe delegate to gemini.setEditorText without mutating Lexical DOM", () => {
    const calls: Array<{ text: string; append?: boolean; opts?: { skipPaste?: boolean } }> = [];
    let mutatedTextContent = false;
    const lexicalEditor = {
      getAttribute: (name: string) => (name === "data-lexical-editor" ? "true" : null),
      hasAttribute: (name: string) => name === "data-lexical-editor",
      focus: () => {},
      dispatchEvent: () => true,
      get textContent() {
        return "";
      },
      set textContent(_v: string) {
        mutatedTextContent = true;
      },
    } as unknown as HTMLElement;

    const gemini = {
      setEditorText(text: string, append?: boolean, opts?: { skipPaste?: boolean }) {
        calls.push({ text, append, opts });
        return true;
      },
    };

    insertMentionProbe(lexicalEditor, gemini);
    clearMentionProbe(lexicalEditor, gemini);

    expect(calls).toEqual([
      { text: "@", append: false, opts: { skipPaste: true } },
      { text: "", append: undefined, opts: undefined },
    ]);
    expect(mutatedTextContent).toBe(false);
  });

  test("insertMentionProbe on Lexical without gemini API never mutates textContent directly", () => {
    let mutatedTextContent = false;
    const dispatched: string[] = [];
    const lexicalEditor = {
      getAttribute: (name: string) => (name === "data-lexical-editor" ? "true" : null),
      hasAttribute: (name: string) => name === "data-lexical-editor",
      focus: () => {},
      dispatchEvent: (e: Event) => {
        dispatched.push(`${e.type}:${(e as InputEvent).inputType ?? ""}`);
        return true;
      },
      get textContent() {
        return "";
      },
      set textContent(_v: string) {
        mutatedTextContent = true;
      },
    } as unknown as HTMLElement;

    insertMentionProbe(lexicalEditor, null);
    expect(mutatedTextContent).toBe(false);
    expect(dispatched.some((d) => d.startsWith("beforeinput:"))).toBe(true);
  });
});
