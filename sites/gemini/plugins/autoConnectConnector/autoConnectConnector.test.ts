import { describe, expect, test } from "bun:test";
import {
  clearMentionProbe,
  extractConnectorChipLabel,
  findConnectorContinueCard,
  findMcpDialogAction,
  hasRelevantConnectorMutation,
  insertMentionProbe,
  isBetterMentionsExcludedRow,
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

  test("extractConnectorChipLabel deduplicates Neon Island UI doubled chip text and sr-only spans", () => {
    const doubled = {
      textContent: "@WebcodexWebcodex",
      getAttribute: () => null,
      querySelector: () => null,
    } as unknown as Element;
    expect(extractConnectorChipLabel(doubled)).toBe("Webcodex");

    const withSrOnly = {
      textContent: "Gemini NotebookGemini Notebook",
      getAttribute: () => null,
      querySelector: () => null,
      childNodes: [
        { nodeType: 1, className: "sr-only", childNodes: [{ nodeType: 3, textContent: "Gemini Notebook" }] },
        { nodeType: 1, className: "label", childNodes: [{ nodeType: 3, textContent: "@Gemini Notebook" }] },
      ],
    } as unknown as Element;
    expect(extractConnectorChipLabel(withSrOnly)).toBe("Gemini Notebook");
  });

  test("hasRelevantConnectorMutation skips Lexical typing but triggers when #at-mentions-v2-panel mounts inside composer dock", () => {
    const editorTarget = {
      closest: (sel: string) => (sel.includes("[data-lexical-editor]") ? {} : null),
    } as unknown as Element;
    expect(hasRelevantConnectorMutation([{ target: editorTarget, addedNodes: [] }])).toBe(false);

    const composerTarget = {
      closest: (sel: string) =>
        sel.split(",").some((part) => part.trim() === "[data-chat-composer-dock]") ? {} : null,
    } as unknown as Element;
    expect(hasRelevantConnectorMutation([{ target: composerTarget, addedNodes: [] }])).toBe(false);

    const addedMentionPanel = {
      nodeType: 1,
      matches: (sel: string) => sel.includes("#at-mentions-v2-panel"),
      querySelector: () => null,
    } as unknown as Node;
    expect(hasRelevantConnectorMutation([{ target: composerTarget, addedNodes: [addedMentionPanel] }])).toBe(true);
  });

  test("findConnectorContinueCard handles deeply nested Neon React cards and zh-TW labels", () => {
    const cont = makeStub("button", { text: "繼續" });
    const dismiss = makeStub("button", { text: "不用了" });
    // Nest buttons 8 levels deep inside the card
    let inner: StubEl = makeStub("div", { children: [dismiss, cont] });
    for (let i = 0; i < 6; i++) inner = makeStub("div", { children: [inner] });
    const card = makeStub("div", {
      children: [
        makeStub("div", { text: "Webcodex" }),
        makeStub("div", { text: "Gemini 可以使用此應用程式來協助處理您的要求" }),
        inner,
      ],
    });
    const root = makeStub("div", { children: [card] });

    const hit = findConnectorContinueCard(root as unknown as ParentNode, ["webcodex"], alwaysVisible);
    expect(hit).not.toBeNull();
    expect(hit?.button).toBe(cont as unknown as HTMLElement);
    expect(hit?.matched).toBe("webcodex");
  });

  test("findMcpDialogAction ignores closed Base UI dialogs and matches zh-TW alertdialog", () => {
    const heading = makeStub("h2", { text: "連接此 MCP 伺服器" });
    const url = makeStub("div", { text: "https://macbook-pro.tail536f7a.ts.net:8443/mcp" });
    const connectBtn = makeStub("button", { text: "連接", disabled: false });
    const closedDialog = makeStub("div", {
      attrs: { role: "dialog" },
      children: [heading, url, connectBtn],
    });
    (closedDialog as unknown as { closest: (s: string) => unknown }).closest = (s: string) =>
      s.includes("[data-closed]") ? {} : null;

    const closedRoot = makeStub("div", { children: [closedDialog] });
    expect(
      findMcpDialogAction(closedRoot as unknown as ParentNode, ["macbook-pro.tail536f7a.ts.net"], null, 1000, alwaysVisible),
    ).toBeNull();

    const openDialog = makeStub("div", {
      attrs: { role: "dialog" },
      children: [
        makeStub("h2", { text: "連接此 MCP 伺服器" }),
        makeStub("div", { text: "https://macbook-pro.tail536f7a.ts.net:8443/mcp" }),
        makeStub("button", { text: "連接", disabled: false }),
      ],
    });
    const openRoot = makeStub("div", { children: [openDialog] });
    const hit = findMcpDialogAction(
      openRoot as unknown as ParentNode,
      ["macbook-pro.tail536f7a.ts.net"],
      null,
      1000,
      alwaysVisible,
    );
    expect(hit?.kind).toBe("connect");
  });

  test("isBetterMentionsExcludedRow respects data-ggpp-bm-* attributes even when React wipes classes, while keeping top-pinned rows discoverable", () => {
    expect(isBetterMentionsExcludedRow({ dataset: { ggppBmHidden: "1" } })).toBe(true);
    expect(isBetterMentionsExcludedRow({ dataset: { ggppBmUnconnected: "1" } })).toBe(true);
    expect(isBetterMentionsExcludedRow({ getAttribute: (k) => (k === "data-ggpp-bm-hidden" ? "1" : null) })).toBe(true);
    expect(isBetterMentionsExcludedRow({ getAttribute: (k) => (k === "data-ggpp-bm-unconnected" ? "1" : null) })).toBe(true);
    expect(isBetterMentionsExcludedRow({ classList: { contains: (c) => c === "ggpp-bm-hidden" } })).toBe(true);
    expect(isBetterMentionsExcludedRow({ classList: { contains: (c) => c === "ggpp-bm-unconnected" } })).toBe(true);
    // Top-pinned BetterMentions rows hide their original slot (`data-ggpp-bm-hidden="1"`) while stamping `moved-to-top`: never exclude them!
    expect(
      isBetterMentionsExcludedRow({
        dataset: { ggppBmHidden: "1", ggppBmMovedToTop: "1" },
        classList: { contains: (c) => c === "ggpp-bm-moved-to-top" },
      }),
    ).toBe(false);
    expect(
      isBetterMentionsExcludedRow({
        getAttribute: (k) => (k === "data-ggpp-bm-hidden" || k === "data-ggpp-bm-moved-to-top" ? "1" : null),
      }),
    ).toBe(false);
    expect(isBetterMentionsExcludedRow({ dataset: {}, getAttribute: () => null, classList: { contains: () => false } })).toBe(false);
    expect(isBetterMentionsExcludedRow(null)).toBe(false);
  });

  test("isOverlayElementVisible accepts opacity:0 mention popups only while html[data-ggpp-silent-composer] is active", async () => {
    const { isOverlayElementVisible } = await import("./index");
    const { isVisible } = await import("../../../../src/lib/dom");

    const prevWin = (globalThis as any).window;
    const prevDoc = (globalThis as any).document;
    let silentAttr = false;
    let styleState = { display: "block", visibility: "visible", opacity: "0" };
    let closedAncestor = false;

    const mentionPopup: any = {
      isConnected: true,
      id: "at-mentions-v2-panel",
      tagName: "DIV",
      className: "",
      textContent: "Connectors Webcodex",
      getBoundingClientRect: () => ({ width: 280, height: 320 }),
      getAttribute: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: (sel: string) => {
        if (closedAncestor && sel.includes("[data-closed]")) return {};
        if (sel.includes("#at-mentions-v2-panel")) return mentionPopup;
        return null;
      },
    };
    const nonMentionCard: any = {
      isConnected: true,
      id: "",
      tagName: "DIV",
      className: "",
      textContent: "Random tooltip",
      getBoundingClientRect: () => ({ width: 120, height: 40 }),
      getAttribute: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
    };

    try {
      (globalThis as any).document = {
        documentElement: {
          hasAttribute: (k: string) => k === "data-ggpp-silent-composer" && silentAttr,
        },
      };
      (globalThis as any).window = {
        getComputedStyle: () => styleState,
      };

      // Normal mode (`silentAttr = false`): opacity: 0 is rejected
      expect(isOverlayElementVisible(mentionPopup, isVisible)).toBe(false);

      // Silent composer mode (`silentAttr = true`): opacity: 0 mention popup is accepted
      silentAttr = true;
      expect(isOverlayElementVisible(mentionPopup, isVisible)).toBe(true);

      // Non-mention element with opacity: 0 is still rejected even during silent composer mode
      expect(isOverlayElementVisible(nonMentionCard, isVisible)).toBe(false);

      // Closed Base UI portal (`[data-closed]`) or `display: none` is still rejected
      closedAncestor = true;
      expect(isOverlayElementVisible(mentionPopup, isVisible)).toBe(false);
      closedAncestor = false;
      styleState = { display: "none", visibility: "visible", opacity: "0" };
      expect(isOverlayElementVisible(mentionPopup, isVisible)).toBe(false);
    } finally {
      (globalThis as any).window = prevWin;
      (globalThis as any).document = prevDoc;
    }
  });

  test("extractEnabledConnectorsFromRelayStore harvests all enabledTools across Chat & Task surfaces while strictly excluding disabledTools", async () => {
    const { extractEnabledConnectorsFromRelayStore } = await import("./index");

    const records: Record<string, any> = {
      "resp:chat": {
        __id: "resp:chat",
        __typename: "assistant_lamda_GetMentionableToolsResponse",
        enabledTools: { __refs: ["tool:1", "tool:2", "tool:3"] },
        disabledTools: { __refs: ["tool:disabled1"] },
      },
      "resp:remy": {
        __id: "resp:remy",
        __typename: "assistant_lamda_GetMentionableToolsResponse",
        enabledTools: { __refs: ["tool:1", "tool:4", "tool:5", "tool:6", "tool:7", "tool:8"] },
        disabledTools: { __refs: ["tool:disabled2"] },
      },
      "tool:1": {
        __typename: "assistant_lamda_GetMentionableToolsResponse_MentionableTool",
        displayText: "Gemini Notebook",
        logoUri: "https://www.gstatic.com/images/branding/productlogos/gemini_notebook/v2/192px.svg",
        logoUriDarkMode: "",
      },
      "tool:2": {
        __typename: "assistant_lamda_GetMentionableToolsResponse_MentionableTool",
        displayText: "Verify AI",
        logoUri: "https://www.gstatic.com/lamda/images/tools/synth_id_light.svg",
        logoUriDarkMode: "https://www.gstatic.com/lamda/images/tools/synth_id_dark.svg",
      },
      "tool:3": {
        __typename: "assistant_lamda_GetMentionableToolsResponse_MentionableTool",
        displayText: "Webcodex",
        logoUri: "https://example.com/webcodex.svg",
      },
      "tool:4": {
        __typename: "assistant_lamda_GetMentionableToolsResponse_MentionableTool",
        displayText: "Mini Rdc",
      },
      "tool:5": {
        __typename: "assistant_lamda_GetMentionableToolsResponse_MentionableTool",
        displayText: "Ego(lite) MCP",
      },
      "tool:6": {
        __typename: "assistant_lamda_GetMentionableToolsResponse_MentionableTool",
        displayText: "Tabbit MCP",
      },
      "tool:7": {
        __typename: "assistant_lamda_GetMentionableToolsResponse_MentionableTool",
        displayText: "GitHub MCP",
      },
      "tool:8": {
        __typename: "assistant_lamda_GetMentionableToolsResponse_MentionableTool",
        displayText: "",
        toolMention: { __ref: "tm:8" },
      },
      "tm:8": {
        __typename: "assistant_lamda_ToolMention",
        toolName: "custom_linear_mcp",
        appName: "Linear MCP",
      },
      "tool:disabled1": {
        __typename: "assistant_lamda_GetMentionableToolsResponse_MentionableTool",
        displayText: "Uninstalled App",
      },
      "tool:disabled2": {
        __typename: "assistant_lamda_GetMentionableToolsResponse_MentionableTool",
        displayText: "Google Ads",
      },
    };

    const fakeSource = {
      getRecordIDs: () => Object.keys(records),
      get: (id: string) => records[id] ?? null,
    };

    const res = extractEnabledConnectorsFromRelayStore(null, fakeSource);
    expect(res.connectors).toEqual([
      "Gemini Notebook",
      "Verify AI",
      "Webcodex",
      "Mini Rdc",
      "Ego(lite) MCP",
      "Tabbit MCP",
      "GitHub MCP",
      "Linear MCP",
    ]);
    expect(res.connectors).not.toContain("Uninstalled App");
    expect(res.connectors).not.toContain("Google Ads");
    expect(res.icons["verify ai"]).toEqual({
      light: "https://www.gstatic.com/lamda/images/tools/synth_id_light.svg",
      dark: "https://www.gstatic.com/lamda/images/tools/synth_id_dark.svg",
    });
    expect(res.icons["webcodex"]).toEqual({
      light: "https://example.com/webcodex.svg",
    });
  });
});
