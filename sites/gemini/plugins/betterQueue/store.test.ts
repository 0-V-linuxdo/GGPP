import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { adopt, formatQuotedSendText, MAX_AGE, MAX_ITEMS, move, prune, stripUnpersistable, type Item } from "./store";
import { computeTrayTop, hasQueueSendBeenAccepted, readComposerNativeQuote, resolveQueueMount } from "./index";
import { isActionableSendButton } from "../gemini";

const item = (id: string, at = 0): Item => ({ id, text: id, model: "", at });

test("prune drops old items, the unsaved new chat and empty queues", () => {
  const now = MAX_AGE + 10;
  const q = prune({ a: [item("old", 0), item("ok", now)], b: [item("x", 0)], new: [item("n", now)] }, now);
  expect(q).toEqual({ a: [item("ok", now)] });
});

test("prune caps a queue", () => {
  const many = Array.from({ length: MAX_ITEMS + 5 }, (_, i) => item(String(i), 1));
  expect(prune({ a: many }, 2).a).toHaveLength(MAX_ITEMS);
});

test("move reorders", () => {
  const list = [item("a"), item("b"), item("c")];
  expect(move(list, "c", 0).map((i) => i.id)).toEqual(["c", "a", "b"]);
  expect(move(list, "a", 9).map((i) => i.id)).toEqual(["b", "c", "a"]);
  expect(move(list, "zz", 0)).toBe(list);
});

test("adopt moves the new chat's queue to its id", () => {
  expect(adopt({ new: [item("a")] }, "c1")).toEqual({ c1: [item("a")] });
  expect(adopt({ c1: [item("x")] }, "c1")).toEqual({ c1: [item("x")] });
});

test("resolveQueueMount anchors inside input-container before .input-area-container and measures inner pill", () => {
  const innerPill = { id: "input-area" } as unknown as HTMLElement;
  const inputAreaV2 = { id: "input-area-v2" } as unknown as HTMLElement;
  const areaContainer = { id: "input-area-container" } as unknown as HTMLElement;
  const composer = {
    querySelector: (sel: string) => {
      if (sel === ".input-area-container") return areaContainer;
      if (sel === "input-area-v2") return inputAreaV2;
      if (sel === "input-area-v2 .input-area") return innerPill;
      return null;
    },
  } as unknown as HTMLElement;

  const target = resolveQueueMount(composer);
  expect(target.beforeEl).toBe(areaContainer);
  expect(target.widthRef).toBe(innerPill);
});

test("queue tray portals into #ggpp-layer above composer overlays and disables row dragging on buttons", () => {
  const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
  expect(src).toMatch(/\.ggpp-q\s*\{[^}]*position:\s*fixed[^}]*pointer-events:\s*auto\s*!important/);
  expect(src).toContain('document.getElementById("ggpp-layer")');
  expect(src).toContain("layer.prepend(tray)");
  expect(src).toContain('closest?.("button")');
  expect(src).toContain("el.draggable = false");
  expect(src).toContain(".ggpp-q button * { pointer-events: none; }");
  // Every queued row must expose an immediate "Send now" action even while Gemini is replying
  expect(src).toContain('"Send now"');
  expect(src).toContain("sendItem(k, it, { immediate: true })");
});

test("isActionableSendButton rejects outer gem-icon-button.stop, Stop aria-labels, and disabled buttons", () => {
  const stopInnerBtn = {
    hasAttribute: () => false,
    getAttribute: (n: string) => (n === "aria-label" ? "Stop response" : null),
    matches: () => false,
    closest: (sel: string) => (sel === ".stop" ? {} : null),
  };
  expect(isActionableSendButton(stopInnerBtn)).toBe(false);

  const ariaDisabledBtn = {
    hasAttribute: () => false,
    getAttribute: (n: string) => (n === "aria-disabled" ? "true" : n === "aria-label" ? "Send message" : null),
    matches: () => false,
    closest: () => null,
  };
  expect(isActionableSendButton(ariaDisabledBtn)).toBe(false);

  const liveSendOrSteerBtn = {
    hasAttribute: () => false,
    getAttribute: (n: string) => (n === "aria-disabled" ? "false" : n === "aria-label" ? "Send message" : null),
    matches: () => false,
    closest: () => null,
  };
  expect(isActionableSendButton(liveSendOrSteerBtn)).toBe(true);
});

test("hasQueueSendBeenAccepted handles live Steer mid-generation sends and virtualized 10-turn scroll windows", () => {
  const u1 = { id: 1 };
  const u2 = { id: 2 };
  const u3 = { id: 3 };

  // While already replying (live Steer): `isReplying` alone must NOT prematurely report accepted before editor clears or new user-query mounts
  expect(
    hasQueueSendBeenAccepted({
      prevUserCount: 2,
      prevLastUser: u2,
      curUsers: [u1, u2],
      editorCleared: false,
      wasReplying: true,
      isReplying: true,
    }),
  ).toBe(false);

  // Virtualized infinite-scroller window capped at 2 user-query nodes: oldest unmounts as u3 mounts (count stays 2, last node changes!)
  expect(
    hasQueueSendBeenAccepted({
      prevUserCount: 2,
      prevLastUser: u2,
      curUsers: [u2, u3],
      editorCleared: false,
      wasReplying: true,
      isReplying: true,
    }),
  ).toBe(true);

  // Editor cleared after clicking enabled Send/Steer button
  expect(
    hasQueueSendBeenAccepted({
      prevUserCount: 2,
      prevLastUser: u2,
      curUsers: [u1, u2],
      editorCleared: true,
      wasReplying: true,
      isReplying: true,
    }),
  ).toBe(true);

  // Attachment-only queued message accepted when composer attachment previews clear
  expect(
    hasQueueSendBeenAccepted({
      prevUserCount: 2,
      prevLastUser: u2,
      curUsers: [u1, u2],
      editorCleared: false,
      attachmentsCleared: true,
      wasReplying: true,
      isReplying: true,
    }),
  ).toBe(true);
});

test("stripUnpersistable drops attachment-bearing items before reload persistence while keeping text items", () => {
  const textOnly = item("t1", 10);
  const withAtt: Item = { id: "a1", text: "", model: "", at: 10, attachments: [{ name: "shot.png", type: "image/png", size: 1234 }] };
  expect(stripUnpersistable({ c1: [textOnly, withAtt], c2: [withAtt] })).toEqual({ c1: [textOnly] });
});

test("formatQuotedSendText preserves native quote as markdown blockquote above message body", () => {
  expect(formatQuotedSendText("继续分析", "betterMentions")).toBe("> betterMentions\n\n继续分析");
  expect(formatQuotedSendText("line2", "line1\n> already")).toBe("> line1\n> already\n\nline2");
  expect(formatQuotedSendText("", "only quote")).toBe("> only quote");
  expect(formatQuotedSendText("plain", "")).toBe("plain");
});

test("readComposerNativeQuote extracts quoted pill text and ignores editor/ggpp chrome", () => {
  const quoteEl = {
    textContent: "subdirectory_arrow_right betterMentions close",
    closest: () => null,
    cloneNode: () => ({
      textContent: "betterMentions",
      querySelectorAll: () => [],
    }),
  };
  const composer = {
    querySelector: (sel: string) => (sel.includes("quoted-text") ? quoteEl : null),
    querySelectorAll: () => [],
  };
  expect(readComposerNativeQuote(composer as unknown as Element)).toBe("betterMentions");
});

test("computeTrayTop clamps queue tray above composer when a native quote pill expands the composer upward", () => {
  // Normal: slotTop is well above refTop
  expect(computeTrayTop(600, 690, 80)).toBe(600);
  // Overlap: composer grew upward so refTop (650) overlaps slotTop (600) + trayHeight (80) = 680
  expect(computeTrayTop(600, 650, 80)).toBe(562);
  // Viewport top floor
  expect(computeTrayTop(2, 40, 80)).toBe(8);
});
