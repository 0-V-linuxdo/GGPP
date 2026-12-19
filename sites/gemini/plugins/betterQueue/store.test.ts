import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { adopt, findDueCountdownItem, findNextAutoSendCandidate,
  findNextImmediateCandidate, formatCountdown, formatQuotedSendText, MAX_AGE, MAX_COUNTDOWN_MS, MAX_ITEMS, move, normalizeQuote, parseCountdownInput, prune, setItemCountdown, stripUnpersistable, updateItemText, type Item } from "./store";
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

test("multiple queued items preserve distinct native quotes across prune, move, adopt, stripUnpersistable, and JSON reload", () => {
  const now = 10_000;
  const q1: Item = { id: "q1", text: "first follow-up", quote: "quote one\r\nline two", model: "Pro", at: now };
  const q2: Item = { id: "q2", text: "second follow-up", quote: "quote\u00a0two\u200b", model: "Flash", at: now + 1 };
  const q3: Item = { id: "q3", text: "", quote: "quote only item", model: "", at: now + 2 };
  const qBlank: Item = { id: "q4", text: "no quote", quote: "   ", model: "", at: now + 3 };

  // Adopt from "new" into a real conversation id while preserving quotes on both existing and adopted items
  const adopted = adopt({ c1: [q1], new: [q2, q3, qBlank] }, "c1");
  expect(adopted.c1.map((x) => x.quote)).toEqual(["quote one\r\nline two", "quote\u00a0two\u200b", "quote only item", "   "]);

  // Reorder with move
  const reordered = move(adopted.c1, "q3", 0);
  expect(reordered.map((x) => [x.id, x.quote])).toEqual([
    ["q3", "quote only item"],
    ["q1", "quote one\r\nline two"],
    ["q2", "quote\u00a0two\u200b"],
    ["q4", "   "],
  ]);

  // Persist -> reload round-trip (stripUnpersistable + JSON + prune)
  const persisted = JSON.parse(JSON.stringify(prune(stripUnpersistable({ c1: reordered }), now + 10)));
  const hydrated = prune(persisted, now + 20);
  expect(hydrated.c1).toEqual([
    { id: "q3", text: "", quote: "quote only item", model: "", at: now + 2 },
    { id: "q1", text: "first follow-up", quote: "quote one\nline two", model: "Pro", at: now },
    { id: "q2", text: "second follow-up", quote: "quote two", model: "Flash", at: now + 1 },
    { id: "q4", text: "no quote", model: "", at: now + 3 },
  ]);
});

test("updateItemText preserves quote when editing text and keeps quote-only items when body is cleared", () => {
  const items: Item[] = [
    { id: "q1", text: "old text", quote: "keep this quote", model: "", at: 1 },
    { id: "q2", text: "plain text", model: "", at: 2 },
  ];

  // Editing text keeps quote intact
  const edited = updateItemText(items, "q1", "new text");
  expect(edited[0]).toEqual({ id: "q1", text: "new text", quote: "keep this quote", model: "", at: 1 });

  // Clearing body text on a quoted item retains the item instead of dropping its quote
  const clearedQuoted = updateItemText(edited, "q1", "   ");
  expect(clearedQuoted).toEqual([
    { id: "q1", text: "", quote: "keep this quote", model: "", at: 1 },
    { id: "q2", text: "plain text", model: "", at: 2 },
  ]);

  // Clearing body text on a plain item without quote or attachments removes it
  const clearedPlain = updateItemText(clearedQuoted, "q2", "");
  expect(clearedPlain).toEqual([{ id: "q1", text: "", quote: "keep this quote", model: "", at: 1 }]);
});

test("formatQuotedSendText and normalizeQuote handle blank lines, NBSP, and zero-width chars cleanly", () => {
  expect(normalizeQuote("  a\u00a0b\u200b  ")).toBe("a b");
  expect(normalizeQuote("   ")).toBeUndefined();
  expect(formatQuotedSendText("follow up", "line1\n\nline2")).toBe("> line1\n>\n> line2\n\nfollow up");
  expect(formatQuotedSendText("follow\u00a0up", "quoted\u00a0text\ufeff")).toBe("> quoted text\n\nfollow up");
});

test("parseCountdownInput parses seconds, English/Chinese units, compound durations, and colon notation", () => {
  expect(parseCountdownInput("30")).toBe(30_000);
  expect(parseCountdownInput("30s")).toBe(30_000);
  expect(parseCountdownInput("2m")).toBe(120_000);
  expect(parseCountdownInput("1m30s")).toBe(90_000);
  expect(parseCountdownInput("1:30")).toBe(90_000);
  expect(parseCountdownInput("1:05:00")).toBe(3_900_000);
  expect(parseCountdownInput("1h")).toBe(3_600_000);
  expect(parseCountdownInput("1h2m3s")).toBe(3_723_000);
  expect(parseCountdownInput("1h 2m 3s")).toBe(3_723_000);
  expect(parseCountdownInput("30秒")).toBe(30_000);
  expect(parseCountdownInput("2分")).toBe(120_000);
  expect(parseCountdownInput("2分钟")).toBe(120_000);
  expect(parseCountdownInput("1小时")).toBe(3_600_000);
  expect(parseCountdownInput("1小时30分10秒")).toBe(5_410_000);
  expect(parseCountdownInput("24h")).toBe(MAX_COUNTDOWN_MS);

  // Invalid, zero, negative, or > 24h inputs
  expect(parseCountdownInput("")).toBeNull();
  expect(parseCountdownInput("   ")).toBeNull();
  expect(parseCountdownInput("0")).toBeNull();
  expect(parseCountdownInput("0s")).toBeNull();
  expect(parseCountdownInput("-5s")).toBeNull();
  expect(parseCountdownInput("25h")).toBeNull();
  expect(parseCountdownInput("1:75")).toBeNull();
  expect(parseCountdownInput("abc")).toBeNull();
  expect(parseCountdownInput("2m xyz")).toBeNull();
});

test("formatCountdown formats remaining milliseconds compactly", () => {
  expect(formatCountdown(0)).toBe("0s");
  expect(formatCountdown(-5000)).toBe("0s");
  expect(formatCountdown(Number.NaN)).toBe("0s");
  expect(formatCountdown(400)).toBe("1s");
  expect(formatCountdown(45_000)).toBe("45s");
  expect(formatCountdown(150_000)).toBe("02:30");
  expect(formatCountdown(3_900_000)).toBe("1:05:00");
});

test("setItemCountdown sets, updates, and clears sendAt on matching items", () => {
  const items: Item[] = [item("a", 1), item("b", 2)];
  const withTimer = setItemCountdown(items, "a", 50_000);
  expect(withTimer[0].sendAt).toBe(50_000);
  expect(withTimer[1].sendAt).toBeUndefined();

  const updated = setItemCountdown(withTimer, "a", 90_000);
  expect(updated[0].sendAt).toBe(90_000);

  const cleared = setItemCountdown(updated, "a", undefined);
  expect("sendAt" in cleared[0]).toBe(false);
  expect(cleared).toEqual(items);
});

test("findNextImmediateCandidate skips future-scheduled items and returns first ready item", () => {
  const now = 10_000;
  const future: Item = { ...item("f1", 1), sendAt: now + 60_000 };
  const plain: Item = item("p1", 2);
  const due: Item = { ...item("d1", 3), sendAt: now - 1_000 };

  expect(findNextImmediateCandidate([future], now)).toBeUndefined();
  expect(findNextImmediateCandidate([future, plain, due], now)?.id).toBe("p1");
  expect(findNextImmediateCandidate([future, due], now)?.id).toBe("d1");
});

test("findDueCountdownItem returns the earliest-due countdown item", () => {
  const now = 10_000;
  const plain: Item = item("p1", 1);
  const future: Item = { ...item("f1", 2), sendAt: now + 5_000 };
  const dueLate: Item = { ...item("d2", 3), sendAt: now - 1_000 };
  const dueEarly: Item = { ...item("d1", 4), sendAt: now - 5_000 };

  expect(findDueCountdownItem([plain, future], now)).toBeUndefined();
  expect(findDueCountdownItem([plain, future, dueLate, dueEarly], now)?.id).toBe("d1");
});

test("prune preserves valid finite positive sendAt and drops invalid sendAt values", () => {
  const now = 10_000;
  const valid: Item = { ...item("ok", now), sendAt: now + 30_000 };
  const badNan = { ...item("nan", now), sendAt: Number.NaN } as Item;
  const badInf = { ...item("inf", now), sendAt: Number.POSITIVE_INFINITY } as Item;
  const badZero = { ...item("zero", now), sendAt: 0 } as Item;
  const badNeg = { ...item("neg", now), sendAt: -100 } as Item;

  const pruned = prune({ c1: [valid, badNan, badInf, badZero, badNeg] }, now + 100);
  expect(pruned.c1).toEqual([
    { id: "ok", text: "ok", model: "", at: now, sendAt: now + 30_000 },
    { id: "nan", text: "nan", model: "", at: now },
    { id: "inf", text: "inf", model: "", at: now },
    { id: "zero", text: "zero", model: "", at: now },
    { id: "neg", text: "neg", model: "", at: now },
  ]);
});

test("findNextAutoSendCandidate sends countdown item early only when enabled", () => {
  const now = 1_000_000;
  const items = [
    { id: "a", text: "scheduled", at: now - 1000, sendAt: now + 30_000 },
    { id: "b", text: "normal", at: now - 500 },
  ];
  expect(findNextAutoSendCandidate(items, now, false)?.id).toBe("b");
  expect(findNextAutoSendCandidate(items, now, true)?.id).toBe("a");
  expect(findNextAutoSendCandidate([items[0]], now, false)).toBeUndefined();
  expect(findNextAutoSendCandidate([items[0]], now, true)?.id).toBe("a");
});

test("readComposerNativeQuotePayloads and restoreComposerNativeQuotes preserve & re-stage native Neon Island quotes without > markdown conversion", async () => {
  const { normalizeQuoteMeta } = await import("./store");
  const { readComposerNativeQuotePayloads, restoreComposerNativeQuotes } = await import("./quoteHelper");
  const { hasQueueSendBeenAccepted } = await import("./index");

  const meta = normalizeQuoteMeta([
    {
      quotedText: "  Native\u00a0quoted line  ",
      requestId: " req_123 ",
      conversationId: " c_abc ",
      prefixContext: "before ",
      suffixContext: " after",
    },
    { quotedText: "   " },
  ]);
  expect(meta).toEqual([
    {
      quotedText: "Native quoted line",
      requestId: "req_123",
      conversationId: "c_abc",
      prefixContext: "before ",
      suffixContext: " after",
    },
  ]);

  // Simulate Neon Island composer DOM + React fiber with highlightToAskContext & quoteIntoComposer
  let stagedQuotes: any[] = [];
  const bannerEl: any = {
    tagName: "DIV",
    hidden: false,
    style: { display: "" },
    textContent: "Native quoted line",
    childNodes: [{ nodeType: 3, textContent: "Native quoted line" }],
    children: [],
    getAttribute: (k: string) => (k === "data-testid" ? "composer-quote-banner" : null),
    closest: () => null,
    matches: (sel: string) => sel.includes("composer-quote-banner"),
    querySelectorAll: () => [],
  };

  const contextProviderFiber = {
    memoizedProps: {
      value: {
        quoteIntoComposer: (q: any) => {
          stagedQuotes.push(q);
        },
      },
    },
    return: null,
  };
  const composerFiber = {
    memoizedProps: {
      highlightToAskContext: {
        quotedContexts: [
          {
            quotedText: "Native quoted line",
            requestId: "req_123",
            conversationId: "c_abc",
          },
        ],
      },
    },
    return: contextProviderFiber,
  };
  const fakeComposer: any = {
    tagName: "DIV",
    __reactFiber$test123: composerFiber,
    parentElement: null,
    closest: () => null,
    querySelector: (sel: string) => {
      if (sel.includes("composer-quote-banner") && stagedQuotes.length > 0) return bannerEl;
      return null;
    },
    querySelectorAll: (sel: string) => {
      if (sel.includes("composer-quote-banner") && stagedQuotes.length > 0) return [bannerEl];
      return [];
    },
  };

  // Capture while active
  stagedQuotes = [{ quotedText: "Native quoted line", requestId: "req_123", conversationId: "c_abc" }];
  const captured = readComposerNativeQuotePayloads(fakeComposer as unknown as Element);
  expect(captured).toEqual([
    { quotedText: "Native quoted line", requestId: "req_123", conversationId: "c_abc" },
  ]);

  // Clear and restore natively via quoteIntoComposer
  stagedQuotes = [];
  const restored = await restoreComposerNativeQuotes(captured, fakeComposer as unknown as Element);
  expect(restored).toBe(true);
  expect(stagedQuotes).toEqual([
    { quotedText: "Native quoted line", requestId: "req_123", conversationId: "c_abc" },
  ]);

  // Quote-only queued send acceptance recognizes quoteCleared
  expect(
    hasQueueSendBeenAccepted({
      prevUserCount: 1,
      prevLastUser: "u1",
      curUsers: ["u1"],
      editorCleared: false,
      quoteCleared: true,
      wasReplying: false,
      isReplying: false,
    }),
  ).toBe(true);
});
