import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { adopt, adoptQueueLoops, advanceQueueAfterSend, DEFAULT_THINKING_LEVEL, findDueCountdownItem, findNextAutoSendCandidate,
  findNextImmediateCandidate, formatCountdown, formatLoopBadge, formatQuotedSendText, formatThinkingLevelLabel, isAutoModelLabel, MAX_AGE, MAX_COUNTDOWN_MS, MAX_ITEMS, MAX_LOOP_COUNT, move, normalizeQuote, normalizeThinkingLevel, parseCountdownInput, parseLoopInput, prune, pruneQueueLoops, setItemCountdown, setItemLoop, setItemModelAndThinking, setItemThinkingLevel, stripUnpersistable, THINKING_LEVELS, updateItemText, type Item, type QueueLoopState } from "./store";
import { computeTrayTop, hasQueueSendBeenAccepted, readComposerNativeQuote, resolveQueueMount } from "./index";
import {
  clearAllPersistedQueueAttachments,
  clearInFlightQueueSend,
  deletePersistedQueueAttachments,
  isQueueFileStoreSupported,
  loadPersistedQueueAttachments,
  markQueueAttachmentIdsDeleted,
  readInFlightQueueSends,
  recordInFlightQueueSend,
  savePersistedQueueAttachment,
  syncPersistedQueueAttachmentIds,
} from "./fileStore";
import {
  extractModelOptionMeta,
  extractSubmenuTriggerCurrentLevel,
  extractThinkingSubmenuCopyFromRadios,
  extractThinkingSubmenuHeaderTitle,
  extractTriggerThinkingLevel,
  isThinkingLevelMenuOption,
  matchThinkingSubmenuOptionLevel,
  normalizeModeThinkingLevel,
  resolveDefaultThinkingMenuCopy,
  resolveFallbackModelTierHint,
  resolvePickerLocale,
} from "../betterModeSelect";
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

test("v0.2.269: parseLoopInput, formatLoopBadge, and setItemLoop handle finite, infinite, and turn-off inputs", () => {
  expect(parseLoopInput("2")).toBe(2);
  expect(parseLoopInput("4x")).toBe(4);
  expect(parseLoopInput("4×")).toBe(4);
  expect(parseLoopInput("×10")).toBe(10);
  expect(parseLoopInput("15 times")).toBe(15);
  expect(parseLoopInput("6次")).toBe(6);
  expect(parseLoopInput("8轮")).toBe(8);
  expect(parseLoopInput(String(MAX_LOOP_COUNT))).toBe(MAX_LOOP_COUNT);
  expect(parseLoopInput("∞")).toBe("inf");
  expect(parseLoopInput("inf")).toBe("inf");
  expect(parseLoopInput("Infinite")).toBe("inf");
  expect(parseLoopInput("forever")).toBe("inf");
  expect(parseLoopInput("无限")).toBe("inf");
  expect(parseLoopInput("1")).toBe(1);
  expect(parseLoopInput("1x")).toBe(1);
  expect(parseLoopInput("off")).toBe(1);
  expect(parseLoopInput("关闭")).toBe(1);

  expect(parseLoopInput("")).toBeNull();
  expect(parseLoopInput("0")).toBeNull();
  expect(parseLoopInput("-3")).toBeNull();
  expect(parseLoopInput("1000")).toBeNull();
  expect(parseLoopInput("abc")).toBeNull();

  expect(formatLoopBadge(4)).toBe("4×");
  expect(formatLoopBadge("inf")).toBe("∞");

  const base = [item("a", 1), item("b", 2)];
  const looped4 = setItemLoop(base, "a", 4);
  expect(looped4[0]).toEqual({ id: "a", text: "a", model: "", at: 1, loop: 4, loopTotal: 4 });
  const loopedInf = setItemLoop(looped4, "a", "inf");
  expect(loopedInf[0]).toEqual({ id: "a", text: "a", model: "", at: 1, loop: "inf" });
  const turnedOff = setItemLoop(loopedInf, "a", 1);
  expect(turnedOff[0]).toEqual({ id: "a", text: "a", model: "", at: 1 });
});

test("v0.2.269: advanceQueueAfterSend repeats per-item finite/infinite loops in place, rearms countdown intervals, and cycles whole-queue loops", () => {
  // 1) Per-item finite loop 4x -> 4 total sends, preserving files & rearming countdownMs on iterations 1..3
  let q: Item[] = setItemCountdown(setItemLoop([item("p1", 100)], "p1", 4), "p1", 100 + 30_000, 30_000);
  const sentOrder: string[] = [];
  for (let step = 1; step <= 4; step++) {
    // Simulate countdown firing right before sendItem
    const sendingNow = 1000 * step;
    q = setItemCountdown(q, "p1", undefined);
    sentOrder.push(q[0].id);
    const res = advanceQueueAfterSend(q, "p1", undefined, sendingNow);
    q = res.items;
    if (step < 4) {
      expect(res.keepFiles).toBe(true);
      expect(q).toHaveLength(1);
      expect(q[0].loop).toBe(4 - step);
      expect(q[0].loopTotal).toBe(4);
      expect(q[0].sendAt).toBe(sendingNow + 30_000);
    } else {
      expect(res.keepFiles).toBe(false);
      expect(q).toHaveLength(0);
    }
  }
  expect(sentOrder).toEqual(["p1", "p1", "p1", "p1"]);

  // 2) Per-item infinite loop stays in place indefinitely
  let infQ: Item[] = setItemLoop([item("inf1", 10), item("after", 20)], "inf1", "inf");
  for (let step = 1; step <= 5; step++) {
    const res = advanceQueueAfterSend(infQ, "inf1", undefined, 500 * step);
    expect(res.keepFiles).toBe(true);
    expect(res.items.map((x) => x.id)).toEqual(["inf1", "after"]);
    expect(res.items[0].loop).toBe("inf");
    infQ = res.items;
  }

  // 3) Whole-queue loop 3x on [A, B] -> exact 6 sends: A, B, A, B, A, B -> empty & queueLoop cleared
  let cycleItems: Item[] = [item("A", 10), item("B", 20)];
  let qLoop: QueueLoopState | undefined = { remaining: 3, pendingIds: ["A", "B"] };
  const cycleSends: string[] = [];
  while (cycleItems.length > 0) {
    const headId = cycleItems[0].id;
    cycleSends.push(headId);
    const res = advanceQueueAfterSend(cycleItems, headId, qLoop, 1000 + cycleSends.length * 100);
    cycleItems = res.items;
    qLoop = res.queueLoop;
  }
  expect(cycleSends).toEqual(["A", "B", "A", "B", "A", "B"]);
  expect(qLoop).toBeUndefined();

  // 4) Combined per-item 2x on A + whole-queue 2x on [A(2x), B] -> A, A, B, A, A, B
  let comboItems: Item[] = [...setItemLoop([item("A", 10)], "A", 2), item("B", 20)];
  let comboLoop: QueueLoopState | undefined = { remaining: 2, pendingIds: ["A", "B"] };
  const comboSends: string[] = [];
  while (comboItems.length > 0) {
    const headId = comboItems[0].id;
    comboSends.push(headId);
    const res = advanceQueueAfterSend(comboItems, headId, comboLoop, 2000 + comboSends.length * 100);
    comboItems = res.items;
    comboLoop = res.queueLoop;
  }
  expect(comboSends).toEqual(["A", "A", "B", "A", "A", "B"]);
  expect(comboLoop).toBeUndefined();
});

test("v0.2.269: prune, pruneQueueLoops, adoptQueueLoops, and subgrid row column alignment rules stay intact", () => {
  const now = 50_000;
  const rawQueues = {
    c1: [
      { id: "q1", text: "repeat me", model: "Carbon", at: now, loop: 3, loopTotal: 4, countdownMs: 60_000 },
      { id: "q2", text: "bad loop", model: "Carbon", at: now, loop: -5 as any, loopTotal: 0 as any },
    ],
  };
  const prunedQ = prune(rawQueues, now + 10);
  expect(prunedQ.c1[0]).toEqual({
    id: "q1",
    text: "repeat me",
    model: "Carbon",
    at: now,
    loop: 3,
    loopTotal: 4,
    countdownMs: 60_000,
  });
  expect("loop" in prunedQ.c1[1]).toBe(false);
  expect("loopTotal" in prunedQ.c1[1]).toBe(false);

  const adoptedL = adoptQueueLoops({ new: { remaining: "inf" } }, "c1");
  expect(adoptedL).toEqual({ c1: { remaining: "inf" } });
  expect(pruneQueueLoops({ c1: { remaining: 3, pendingIds: ["q1", "gone"] }, emptyConv: { remaining: 2 } }, prunedQ)).toEqual({
    c1: { remaining: 3, pendingIds: ["q1"] },
  });

  const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
  expect(src).toContain("grid-template-columns: subgrid");
  expect(src).toContain("qDisabledIconSlot(moveTopPaths");
  expect(src).toContain("ggpp-q-loop-chip");
  expect(src).toContain("openLoopModal");
});

test("per-message thinking level defaults to High, normalizes EN/CJK labels, survives loops/edits/prune, and extracts live trigger/submenu states", () => {
  expect(DEFAULT_THINKING_LEVEL).toBe("high");
  expect(THINKING_LEVELS).toEqual(["low", "medium", "high"]);

  expect(normalizeThinkingLevel("High")).toBe("high");
  expect(normalizeThinkingLevel("extended")).toBe("high");
  expect(normalizeThinkingLevel("高")).toBe("high");
  expect(normalizeThinkingLevel("Medium")).toBe("medium");
  expect(normalizeThinkingLevel("med")).toBe("medium");
  expect(normalizeThinkingLevel("中")).toBe("medium");
  expect(normalizeThinkingLevel("Low")).toBe("low");
  expect(normalizeThinkingLevel("standard")).toBe("low");
  expect(normalizeThinkingLevel("minimal")).toBe("low");
  expect(normalizeThinkingLevel("低")).toBe("low");
  expect(normalizeThinkingLevel("turbo")).toBeUndefined();
  expect(normalizeThinkingLevel("")).toBeUndefined();

  expect(formatThinkingLevelLabel("low")).toBe("Low");
  expect(formatThinkingLevelLabel("medium")).toBe("Medium");
  expect(formatThinkingLevelLabel("high")).toBe("High");

  expect(isAutoModelLabel("Auto")).toBe(true);
  expect(isAutoModelLabel("自动")).toBe(true);
  expect(isAutoModelLabel("Carbon")).toBe(false);

  const items: Item[] = [
    { id: "q1", text: "first", model: "Carbon", thinkingLevel: "high", at: 1000, loop: 3, loopTotal: 3 },
    { id: "q2", text: "second", model: "Neon", at: 1001 },
  ];
  const afterLevel = setItemThinkingLevel(items, "q1", "medium");
  expect(afterLevel[0].thinkingLevel).toBe("medium");
  expect(afterLevel[1].thinkingLevel).toBeUndefined();

  const afterModel = setItemModelAndThinking(afterLevel, "q2", "Helium");
  expect(afterModel[1]).toEqual({
    id: "q2",
    text: "second",
    model: "Helium",
    thinkingLevel: "high",
    at: 1001,
  });

  // Loop & edit preserve thinkingLevel
  const looped = advanceQueueAfterSend(afterLevel, "q1", undefined, 2000);
  expect(looped.items[0].thinkingLevel).toBe("medium");
  const edited = updateItemText(looped.items, "q1", "first updated");
  expect(edited[0].thinkingLevel).toBe("medium");

  // Prune normalizes valid thinkingLevel and drops corrupt values
  const pruned = prune(
    {
      c1: [
        { id: "a", text: "ok", model: "Carbon", thinkingLevel: "高" as any, at: 5000 },
        { id: "b", text: "bad", model: "Carbon", thinkingLevel: "invalid" as any, at: 5000 },
      ],
    },
    5010,
  );
  expect(pruned.c1[0].thinkingLevel).toBe("high");
  expect("thinkingLevel" in pruned.c1[1]).toBe(false);

  // BetterModeSelect live trigger & submenu extraction (English & Simplified Chinese Neon Island DOM)
  expect(normalizeModeThinkingLevel("高")).toBe("high");
  expect(
    extractTriggerThinkingLevel({
      getAttribute: (n: string) => (n === "aria-label" ? "已选模型：Carbon 高" : null),
      textContent: "Carbon 高",
    } as any),
  ).toBe("high");
  expect(
    extractTriggerThinkingLevel({
      getAttribute: (n: string) => (n === "aria-label" ? "Selected model: Neon Medium" : null),
      textContent: "Neon Medium",
    } as any),
  ).toBe("medium");
  expect(
    extractTriggerThinkingLevel({
      getAttribute: (n: string) => (n === "aria-label" ? "Selected model: Carbon" : null),
      textContent: "Carbon",
    } as any),
  ).toBeUndefined();

  // Concatenated CJK menuitemradio text from live Neon Island ("低快速、高效", "中深度适中", "高超级详尽") and header "思考等级高"
  const mkMenuRow = (text: string, hasPopup = false) =>
    ({
      dataset: {},
      getAttribute: (n: string) => (hasPopup && n === "aria-haspopup" ? "menu" : null),
      textContent: text,
      innerText: text,
    }) as unknown as HTMLElement;

  expect(isThinkingLevelMenuOption(mkMenuRow("思考等级\n高", true))).toBe(true);
  expect(isThinkingLevelMenuOption(mkMenuRow("思考等级高"))).toBe(true);
  expect(extractSubmenuTriggerCurrentLevel(mkMenuRow("思考等级\n高", true))).toBe("high");
  expect(extractSubmenuTriggerCurrentLevel(mkMenuRow("Thinking level\nMedium", true))).toBe("medium");
  expect(matchThinkingSubmenuOptionLevel(mkMenuRow("低快速、高效"))).toBe("low");
  expect(matchThinkingSubmenuOptionLevel(mkMenuRow("中深度适中"))).toBe("medium");
  expect(matchThinkingSubmenuOptionLevel(mkMenuRow("高超级详尽"))).toBe("high");
  expect(matchThinkingSubmenuOptionLevel(mkMenuRow("High\nDeeper reasoning"))).toBe("high");

  const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "index.ts"), "utf8");
  expect(src).toContain("defaultThinkingLevel:");
  expect(src).toContain('default: "high"');
  expect(src).toContain("ggpp-q-model-name");
  expect(src).toContain("ggpp-q-model-level");
  expect(src).toContain('variant: "native"');
  expect(src).toContain("dividerBefore: true");
  expect(src).toContain("submenu: () =>");
  expect(src).toContain("switchModelAndThinking");
});

test("native Gemini cascading model + thinking-level copy and 28px/20px layout contract", () => {
  // 1. Official English, Simplified Chinese, and Traditional Chinese native picker copy
  const enCopy = resolveDefaultThinkingMenuCopy("en");
  expect(enCopy.headerTitle).toBe("Thinking level");
  expect(enCopy.levels.low).toEqual({ title: "Low", subtitle: "Fast and efficient" });
  expect(enCopy.levels.medium).toEqual({ title: "Medium", subtitle: "Balanced depth" });
  expect(enCopy.levels.high).toEqual({ title: "High", subtitle: "Extra thorough" });

  const zhCnCopy = resolveDefaultThinkingMenuCopy("zh-CN");
  expect(zhCnCopy.headerTitle).toBe("思考等级");
  expect(zhCnCopy.levels.low).toEqual({ title: "低", subtitle: "快速、高效" });
  expect(zhCnCopy.levels.medium).toEqual({ title: "中", subtitle: "深度适中" });
  expect(zhCnCopy.levels.high).toEqual({ title: "高", subtitle: "超级详尽" });

  const zhTwCopy = resolveDefaultThinkingMenuCopy("zh-TW");
  expect(zhTwCopy.headerTitle).toBe("思考等級");
  expect(zhTwCopy.levels.high).toEqual({ title: "高", subtitle: "極致詳盡" });

  // 2. Locale detection from live catalog hints / trigger aria-label / html lang
  expect(resolvePickerLocale({ hints: ["Everyday help", "Deeper analysis", "Code & complex work"], docLang: "zh-CN" })).toBe("en");
  expect(resolvePickerLocale({ hints: ["日常帮助", "更深入的分析", "代码和复杂工作"], docLang: "en" })).toBe("zh-CN");
  expect(resolvePickerLocale({ hints: ["日常協助", "程式碼與複雜工作"], docLang: "en" })).toBe("zh-TW");
  expect(resolvePickerLocale({ hints: [], triggerAria: "已选模型：Carbon 高", docLang: "en" })).toBe("zh-CN");

  // 3. Fallback model tier descriptions and live zh-CN Neon Island tier heading extraction
  expect(resolveFallbackModelTierHint("Helium", "en")).toBe("Everyday help");
  expect(resolveFallbackModelTierHint("Neon", "en")).toBe("Deeper analysis");
  expect(resolveFallbackModelTierHint("Carbon", "en")).toBe("Code & complex work");
  expect(resolveFallbackModelTierHint("Carbon", "zh-CN")).toBe("代码和复杂工作");

  const mkRow = (text: string, hasPopup = false) =>
    ({
      dataset: {},
      getAttribute: (n: string) => (hasPopup && n === "aria-haspopup" ? "menu" : null),
      textContent: text,
      innerText: text,
    }) as unknown as HTMLElement;

  expect(extractModelOptionMeta(mkRow("日常帮助\nHelium"), "Carbon")).toEqual({ name: "Helium", hint: "日常帮助" });
  expect(extractModelOptionMeta(mkRow("更深入的分析\nNeon"), "Carbon")).toEqual({ name: "Neon", hint: "更深入的分析" });
  expect(extractModelOptionMeta(mkRow("代码和复杂工作\nCarbon"), "Carbon")).toEqual({ name: "Carbon", hint: "代码和复杂工作" });

  expect(extractThinkingSubmenuHeaderTitle(mkRow("Thinking level\nHigh", true))).toBe("Thinking level");
  expect(extractThinkingSubmenuHeaderTitle(mkRow("思考等级\n高", true))).toBe("思考等级");
  const harvestedRadios = extractThinkingSubmenuCopyFromRadios([
    mkRow("Low\nFast and efficient"),
    mkRow("Medium\nBalanced depth"),
    mkRow("High\nExtra thorough"),
  ]);
  expect(harvestedRadios.low).toEqual({ title: "Low", subtitle: "Fast and efficient" });
  expect(harvestedRadios.medium).toEqual({ title: "Medium", subtitle: "Balanced depth" });
  expect(harvestedRadios.high).toEqual({ title: "High", subtitle: "Extra thorough" });

  // 4. Native cascading menu CSS & UI DOM contract
  const uiCss = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../ui/ui.css"), "utf8");
  const uiSrc = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../ui/index.ts"), "utf8");
  expect(uiCss).toContain("#ggpp-layer .ggpp-menu.ggpp-menu-native");
  expect(uiCss).toContain("border-radius: 28px;");
  expect(uiCss).toContain("border-radius: 20px;");
  expect(uiCss).toContain(".ggpp-menu-native-lead");
  expect(uiCss).toContain(".ggpp-menu-sublabel");
  expect(uiSrc).toContain('el.dataset.submenuOpen = "true"');
  expect(uiSrc).toContain("it.dividerBefore");
});

test("v0.2.277 image-attached queue persistence, 300ms self-echo immunity, and window-capture yield contracts", async () => {
  const baseDir = dirname(fileURLToPath(import.meta.url));
  const bqSrc = readFileSync(resolve(baseDir, "./index.ts"), "utf8");
  const acSrc = readFileSync(resolve(baseDir, "../autoConnectors/index.ts"), "utf8");
  const ciSrc = readFileSync(resolve(baseDir, "../customInstructions/index.ts"), "utf8");
  const gmSrc = readFileSync(resolve(baseDir, "../gemini/index.ts"), "utf8");

  // 1. 300ms save() -> ctx.data.set -> data:changed self-echo must never wipe queued attachment items
  expect(bqSrc).toContain("selfSaveDepth++;");
  expect(bqSrc).toContain("if (sending || selfSaveDepth > 0) return;");
  expect(bqSrc).toContain("(it) => it?.attachments?.length && itemFiles.has(it.id) && allowedRemoteAtts.has(it.id)");

  // 2. BetterQueueApi.shouldInterceptSubmit yields AutoConnectors, CustomInstructions, and Gemini Core image bridge
  expect(bqSrc).toContain("shouldInterceptSubmit:");
  expect(bqSrc).toContain("if (opts?.ctrlKey || opts?.metaKey) return false;");
  expect(acSrc).toContain("?.shouldInterceptSubmit?.(normalizeSubmitMods(opts))");
  expect(acSrc).toContain("if (shouldYieldToBetterQueue(opts)) return null;");
  expect(acSrc).toContain("if (shouldYieldToBetterQueue(modOpts)) return false;");
  expect(ciSrc).toContain("?.shouldInterceptSubmit?.(normalizeSubmitMods(opts))");
  expect(ciSrc).toContain("if (shouldYieldToBetterQueue(opts)) return null;");
  expect(gmSrc).toContain("!generating &&");
  expect(gmSrc).toContain("!isAwaitingSubagentSynthesis() &&");
  expect(gmSrc).toContain("!betterQueueShouldIntercept &&");

  // 3. Async native attachment removal before fallback reset, page-realm DataTransfer, uploadsPending gate, and thumbnail preview
  expect(bqSrc).toContain("await until(() => !composerHasAttachments(), 360);");
  expect(bqSrc).toContain("resolveNetHookWindow()");
  expect(bqSrc).toContain("composerHasPendingAttachmentUpload(gemini.composer())");
  expect(bqSrc).toContain("withInstructions || files.length > 0");
  expect(bqSrc).toContain("ggpp-q-att-thumb");

  // 4. Safe no-op fallback when indexedDB is absent, plus full round-trip with an in-memory IDB mock
  const prevIdb = (globalThis as Record<string, unknown>).indexedDB;
  try {
    (globalThis as Record<string, unknown>).indexedDB = undefined;
    expect(isQueueFileStoreSupported()).toBe(false);
    const dummyFile = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
    const dummyItem: Item = {
      id: "q_att_1",
      text: "check screenshot",
      model: "Carbon",
      thinkingLevel: "high",
      at: 100_000,
      attachments: [{ name: "shot.png", type: "image/png", size: 4 }],
    };
    expect(await savePersistedQueueAttachment("conv123", dummyItem, [dummyFile])).toBe(false);

    // Install lightweight mock IndexedDB to verify binary ArrayBuffer round-trip, sync, and TTL pruning
    const records = new Map<string, unknown>();
    const makeStore = () => ({
      put: (val: { id: string }) => {
        records.set(val.id, structuredClone(val));
      },
      delete: (id: string) => {
        records.delete(id);
      },
      clear: () => {
        records.clear();
      },
      getAll: () => {
        const req: { result: unknown[]; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
          result: Array.from(records.values()).map((v) => structuredClone(v)),
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    });
    const fakeDb = {
      objectStoreNames: { contains: () => true },
      createObjectStore: () => makeStore(),
      transaction: () => {
        const tx: {
          objectStore: () => ReturnType<typeof makeStore>;
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
        } = {
          objectStore: () => makeStore(),
          oncomplete: null,
          onerror: null,
          onabort: null,
        };
        queueMicrotask(() => {
          queueMicrotask(() => tx.oncomplete?.());
        });
        return tx;
      },
    };
    (globalThis as Record<string, unknown>).indexedDB = {
      open: () => {
        const req: {
          result: typeof fakeDb;
          onupgradeneeded: (() => void) | null;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
          onblocked: (() => void) | null;
        } = {
          result: fakeDb,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
          onblocked: null,
        };
        queueMicrotask(() => {
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      },
    };

    expect(isQueueFileStoreSupported()).toBe(true);
    expect(await savePersistedQueueAttachment("new", dummyItem, [dummyFile])).toBe(false);
    expect(await savePersistedQueueAttachment("conv123", dummyItem, [dummyFile])).toBe(true);

    const loaded = await loadPersistedQueueAttachments(100_500);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].convKey).toBe("conv123");
    expect(loaded[0].item.text).toBe("check screenshot");
    expect(loaded[0].files).toHaveLength(1);
    expect(loaded[0].files[0].name).toBe("shot.png");
    expect(loaded[0].files[0].type).toBe("image/png");
    expect(new Uint8Array(await loaded[0].files[0].arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));

    // Sync metadata edit (e.g. text edited in queue) & prune deleted item
    const editedItem: Item = { ...dummyItem, text: "edited prompt" };
    await syncPersistedQueueAttachmentIds(new Map([["q_att_1", editedItem]]));
    const reloaded = await loadPersistedQueueAttachments(100_600);
    expect(reloaded[0].item.text).toBe("edited prompt");

    // Authoritative `allowedIds` manifest purges orphan IndexedDB records on cold load
    const manifestFiltered = await loadPersistedQueueAttachments(100_700, new Set(["q_other_live"]));
    expect(manifestFiltered).toHaveLength(0);
    expect(records.size).toBe(0);

    // Tombstone race guard: deleting an attachment item while `savePersistedQueueAttachment` is in-flight prevents ghost IDB resurrection
    const raceItem: Item = { ...dummyItem, id: "q_att_race_ghost", text: "should never resurrect" };
    const savePromise = savePersistedQueueAttachment("conv123", raceItem, [dummyFile]);
    markQueueAttachmentIdsDeleted(["q_att_race_ghost"]);
    expect(await savePromise).toBe(false);
    expect(await loadPersistedQueueAttachments(100_800)).toHaveLength(0);
    expect(records.size).toBe(0);

    // In-flight send journal round-trip & cleanup for mid-send reload reconciliation
    recordInFlightQueueSend({ id: "q_send_1", convKey: "conv123", text: "run audit", at: 100_900 });
    expect(readInFlightQueueSends(101_000).get("q_send_1")?.text).toBe("run audit");
    clearInFlightQueueSend("q_send_1");
    expect(readInFlightQueueSends(101_000).has("q_send_1")).toBe(false);

    // Re-save and verify expired beyond MAX_AGE is skipped and purged
    const freshItem: Item = { ...dummyItem, id: "q_att_ttl" };
    expect(await savePersistedQueueAttachment("conv123", freshItem, [dummyFile])).toBe(true);
    const expired = await loadPersistedQueueAttachments(100_000 + MAX_AGE + 10);
    expect(expired).toHaveLength(0);

    await deletePersistedQueueAttachments(["q_att_ttl"]);
    await clearAllPersistedQueueAttachments();
    expect(records.size).toBe(0);
  } finally {
    (globalThis as Record<string, unknown>).indexedDB = prevIdb;
  }
});

test("v0.2.340: adopt() promotes originConvKey='new' to target id while refusing to hijack items bound to a foreign concrete conversation", () => {
  const newChatItem: Item = {
    id: "q_home_1",
    text: "follow up on new chat",
    model: "Pro",
    at: 1_000,
    originConvKey: "new",
    originWriterId: "bqw-tab-a",
  };
  const foreignLeakedItem: Item = {
    id: "q_browser_sessions",
    text: "问题描述: 目前选择浏览器后,会立即开始Reading...",
    model: "Pro",
    at: 1_100,
    originConvKey: "bef821fda5be3ffe",
    originWriterId: "bqw-tab-b",
  };
  const existingHuixiItem: Item = {
    id: "q_huixi_existing",
    text: "核对采购退货单",
    model: "Pro",
    at: 900,
    originConvKey: "0f371bf16d2d0898",
  };

  const next = adopt(
    {
      new: [newChatItem, foreignLeakedItem],
      "0f371bf16d2d0898": [existingHuixiItem],
    },
    "0f371bf16d2d0898",
  );

  expect(next.new).toBeUndefined();
  expect(next["0f371bf16d2d0898"]?.map((i) => i.id)).toEqual(["q_huixi_existing", "q_home_1"]);
  expect(next["0f371bf16d2d0898"]?.[1]?.originConvKey).toBe("0f371bf16d2d0898");
  expect(next["bef821fda5be3ffe"]?.map((i) => i.id)).toEqual(["q_browser_sessions"]);
});
