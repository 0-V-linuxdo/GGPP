import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildEnvelopeFromLegacyV1,
  createColdBootAutoDrainGuard,
  fromFileStoreConvKey,
  HOME_NEW_PERSIST_CONV_KEY,
  hydrateCompactAttachmentBackups,
  parseQueueEnvelope,
  QUEUE_ENVELOPE_LS_KEY,
  readSyncLocalStorageEnvelope,
  reconcileQueueEnvelopes,
  serializeCompactAttachmentBackups,
  toFileStoreConvKey,
  writeSyncLocalStorageEnvelope,
  type PersistedQueueEnvelope,
} from "./persistence";
import { MAX_AGE, prune, stripUnpersistable, type Item } from "./store";

const mkItem = (id: string, text: string, at: number, extra: Partial<Item> = {}): Item => ({
  id,
  text,
  model: "Carbon",
  thinkingLevel: "high",
  at,
  ...extra,
});

describe("v0.2.339 BetterQueue multi-layer browser-restart persistence & zero-delay Enter contracts", () => {
  test("30-day MAX_AGE retention preserves weekend/multi-day queued items while default prune omits `new` unless keepNew=true", () => {
    expect(MAX_AGE).toBe(30 * 24 * 60 * 60_000);
    const now = 1_800_000_000_000;
    const fiveDaysAgo = now - 5 * 24 * 60 * 60_000;
    const q = {
      conv1: [mkItem("q1", "still valid after 5 days", fiveDaysAgo)],
      new: [mkItem("qn", "home draft queued before restart", fiveDaysAgo)],
    };

    // Legacy default (`keepNew` omitted) keeps backward compatibility with `store.test.ts`
    const legacyPruned = prune(q, now);
    expect(Object.keys(legacyPruned)).toEqual(["conv1"]);

    // Persistence envelope (`keepNew: true`) preserves `/app` `"new"` across reload & restart!
    const restartPruned = prune(q, now, { keepNew: true });
    expect(Object.keys(restartPruned).sort()).toEqual(["conv1", "new"]);
  });

  test("L2 synchronous localStorage round-trip and L1/L2/L3 multi-tab envelope reconciliation with tombstones", () => {
    const now = 1_800_000_100_000;
    const mem = new Map<string, string>();
    const fakeLs = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mem.set(k, v);
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
    };

    // Tab A wrote rev=3 with `q_deleted` tombstoned and `q_edit` updated, plus `"new"` home queue
    const tabAEnv: PersistedQueueEnvelope = {
      schemaVersion: 2,
      rev: 3,
      updatedAt: now - 200,
      writerId: "tab_a",
      queues: {
        "19ccd96177ff5a78": [mkItem("q_edit", "updated text from Tab A", now - 1000)],
        new: [mkItem("q_home", "queued on /app home", now - 500)],
      },
      queueLoops: {
        "19ccd96177ff5a78": { remaining: 3, pendingIds: ["q_edit"] },
      },
      queueAttachmentIds: {},
      tombstones: {
        q_deleted: now - 200,
      },
    };

    // Tab B had an older rev=2 snapshot that still contained `q_deleted`, stale `q_edit`, AND an independent `q_tab_b`
    const tabBEnv: PersistedQueueEnvelope = {
      schemaVersion: 2,
      rev: 2,
      updatedAt: now - 800,
      writerId: "tab_b",
      queues: {
        "19ccd96177ff5a78": [
          mkItem("q_deleted", "already sent in Tab A", now - 3000),
          mkItem("q_edit", "old text in Tab B", now - 1000),
        ],
        other_conv: [
          mkItem("q_tab_b", "independent item in Tab B with image", now - 600, {
            attachments: [{ name: "shot.png", type: "image/png", size: 64 }],
          }),
        ],
      },
      queueLoops: {},
      queueAttachmentIds: {
        other_conv: ["q_tab_b"],
      },
      tombstones: {},
    };

    expect(writeSyncLocalStorageEnvelope(tabAEnv, fakeLs)).toBe(true);
    expect(mem.has(QUEUE_ENVELOPE_LS_KEY)).toBe(true);
    const readBackL2 = readSyncLocalStorageEnvelope(now, fakeLs);
    expect(readBackL2?.queues.new?.[0]?.text).toBe("queued on /app home");

    const reconciled = reconcileQueueEnvelopes([readBackL2, tabBEnv], now);
    expect(reconciled.rev).toBe(3);
    // 1) Tombstoned `q_deleted` must NOT resurrect from Tab B!
    // 2) Newer `q_edit` text from rev=3 wins over rev=2!
    expect(reconciled.queues["19ccd96177ff5a78"]?.map((x) => `${x.id}:${x.text}`)).toEqual([
      "q_edit:updated text from Tab A",
    ]);
    // 3) Independent non-tombstoned `q_tab_b` and its attachment manifest from Tab B are preserved!
    expect(reconciled.queues.other_conv?.map((x) => x.id)).toEqual(["q_tab_b"]);
    expect(reconciled.queueAttachmentIds.other_conv).toEqual(["q_tab_b"]);
    // 4) Home-route `"new"` item is preserved!
    expect(reconciled.queues.new?.map((x) => x.id)).toEqual(["q_home"]);
  });

  test("survives complete origin wipe (Clear-Site-Data / clear-on-exit) via L1 GM envelope + compact base64 attachment backup", async () => {
    const now = 1_800_000_200_000;
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const imgFile = new File([pngBytes], "restart-proof.png", {
      type: "image/png",
      lastModified: now - 1000,
    });
    const attItem = mkItem("q_img_restart", "analyze image after browser restart", now - 1000, {
      attachments: [{ name: "restart-proof.png", type: "image/png", size: pngBytes.length }],
    });

    // Backing set retains attachment item metadata inside the v2 envelope
    const backed = new Set(["q_img_restart"]);
    const persistedQueues = stripUnpersistable({ conv_restart: [attItem] }, backed);
    expect(persistedQueues.conv_restart).toHaveLength(1);

    const l1Envelope = parseQueueEnvelope(
      {
        schemaVersion: 2,
        rev: 5,
        updatedAt: now,
        writerId: "gm_writer",
        queues: persistedQueues,
        queueLoops: {},
        queueAttachmentIds: { conv_restart: ["q_img_restart"] },
        tombstones: {},
      },
      now,
    );
    const l1CompactBlobs = await serializeCompactAttachmentBackups(
      [{ id: "q_img_restart", convKey: "conv_restart", files: [imgFile], at: attItem.at }],
      {},
      {},
      undefined,
      now,
    );

    // Simulate browser restart where L2 (localStorage) and L3/L4 (IndexedDB) were completely wiped (`null`)
    const reconciledAfterOriginWipe = reconcileQueueEnvelopes([l1Envelope, null, null], now + 60_000);
    expect(reconciledAfterOriginWipe.queues.conv_restart?.[0]?.id).toBe("q_img_restart");

    const hydratedFiles = hydrateCompactAttachmentBackups(
      l1CompactBlobs,
      reconciledAfterOriginWipe.tombstones,
      now + 60_000,
    );
    expect(hydratedFiles).toHaveLength(1);
    expect(hydratedFiles[0].id).toBe("q_img_restart");
    expect(hydratedFiles[0].convKey).toBe("conv_restart");
    expect(hydratedFiles[0].files[0].name).toBe("restart-proof.png");
    expect(new Uint8Array(await hydratedFiles[0].files[0].arrayBuffer())).toEqual(pngBytes);

    // Verify `"new"` <-> `"__home_new__"` mapping for L4 fileStore compatibility
    expect(toFileStoreConvKey("new")).toBe(HOME_NEW_PERSIST_CONV_KEY);
    expect(fromFileStoreConvKey(HOME_NEW_PERSIST_CONV_KEY)).toBe("new");

    // Verify legacy v1 migration into v2 envelope
    const migrated = buildEnvelopeFromLegacyV1(
      { queues: { c_abc123456789: [mkItem("q_v1", "from v1", now - 500)] } },
      now,
    );
    expect(migrated?.queues.abc123456789?.[0]?.id).toBe("q_v1");
  });

  test("ColdBootAutoDrainGuard blocks premature auto-drain across >10s multi-tab restart hydration until a real turn finishes", () => {
    const guard = createColdBootAutoDrainGuard();
    guard.addRestoredKeys(["19ccd96177ff5a78"]);
    expect(guard.isHeld("c_19ccd96177ff5a78")).toBe(true);

    // t=8s after cold multi-tab browser restart: historical 6-turn chat finishes hydrating DOM (`isGenerating` flips false)
    // Under the old 2500ms timer, this falsely auto-drained the restored queue! Now it locks in baseline & holds!
    const allowOnColdHydrate = guard.shouldAllowAutoDrainOnCompletion("19ccd96177ff5a78", {
      userCount: 6,
      modelCount: 6,
      tailModelTextLen: 420,
    });
    expect(allowOnColdHydrate).toBe(false);
    expect(guard.isHeld("19ccd96177ff5a78")).toBe(true);

    // Repeating idle checks with unchanged transcript STILL holds the restored queue safely
    expect(
      guard.shouldAllowAutoDrainOnCompletion("19ccd96177ff5a78", {
        userCount: 6,
        modelCount: 6,
        tailModelTextLen: 420,
      }),
    ).toBe(false);

    // Once a real turn streams (`userCount: 7, modelCount: 7`) and completes, auto-drain is allowed!
    guard.observeChatSnapshot("19ccd96177ff5a78", {
      userCount: 7,
      modelCount: 7,
      tailModelTextLen: 85,
      isGenerating: true,
    });
    expect(
      guard.shouldAllowAutoDrainOnCompletion("19ccd96177ff5a78", {
        userCount: 7,
        modelCount: 7,
        tailModelTextLen: 310,
      }),
    ).toBe(true);
    expect(guard.isHeld("19ccd96177ff5a78")).toBe(false);
  });

  test("BetterQueue registers StartAt.Init, zero-await synchronous Enter/service startup, and Task/Steer busy-state coverage", () => {
    const baseDir = dirname(fileURLToPath(import.meta.url));
    const bqSrc = readFileSync(resolve(baseDir, "./index.ts"), "utf8");
    const gmSrc = readFileSync(resolve(baseDir, "../gemini/index.ts"), "utf8");

    // 1. BetterQueue runs at `StartAt.Init` with synchronous `start(ctx)` (zero top-level `await` before keydown & provide)
    expect(bqSrc).toContain('startAt: "Init",');
    expect(bqSrc).toContain("start(ctx) {");
    expect(bqSrc).not.toContain("async start(ctx)");

    const startIdx = bqSrc.indexOf("start(ctx) {");
    const keydownIdx = bqSrc.indexOf('window.addEventListener(\n      "keydown",', startIdx);
    const provideIdx = bqSrc.indexOf('ctx.provide("betterQueue",', startIdx);
    const asyncHydrateCallIdx = bqSrc.indexOf("void hydrateAsyncPersistence();", startIdx);
    expect(startIdx).toBeGreaterThan(0);
    expect(keydownIdx).toBeGreaterThan(startIdx);
    expect(provideIdx).toBeGreaterThan(startIdx);
    expect(asyncHydrateCallIdx).toBeGreaterThan(keydownIdx);
    expect(asyncHydrateCallIdx).toBeGreaterThan(provideIdx);

    // 2. Task/Agent Stop->Steer swap, ChatSessionContext stream, Relay RUNNING, composedPath(), and chips-only drafts
    expect(gmSrc).toContain("steer:");
    expect(gmSrc).toContain("const hasSteer = qa(SEL.steer).some(");
    expect(bqSrc).toContain("!!visibleSteerButton()");
    expect(bqSrc).toContain("readIslandChatSessionActivity(document, gemini.SEL.modelResponse)");
    expect(bqSrc).toContain('readRelayConversationState(document, curConvId) === "running"');
    expect(bqSrc).toContain("composedPath()");
    expect(bqSrc).toContain("resolveEffectiveComposerDraftText()");
  });

  test("v0.2.340: enforces originConvKey bucket affinity across parse/reconcile, cross-tab queues.new isolation, legacy .338 tombstone bridging, and sendItem route guards", () => {
    const now = 1_798_878_200_000;
    const crossLeakedRaw = {
      schemaVersion: 2,
      rev: 7,
      updatedAt: now - 1_000,
      writerId: "bqw-tab-huixi",
      queues: {
        // Mis-bucketed under 汇喜 v3 (`0f371bf16d2d0898`), but stamped with `originConvKey: "bef821fda5be3ffe"` (Browser Sessions)!
        "0f371bf16d2d0898": [
          {
            id: "q-mye54f4o-glypoh",
            text: "问题描述: 目前选择浏览器后,会立即开始Reading...",
            model: "Thinking",
            at: now - 20_000,
            originConvKey: "c_bef821fda5be3ffe",
            originWriterId: "bqw-tab-bs",
          },
        ],
      },
      queueLoops: {},
      queueAttachmentIds: {},
      tombstones: {},
    };

    const parsed = parseQueueEnvelope(crossLeakedRaw, now);
    expect(parsed?.queues["0f371bf16d2d0898"]).toBeUndefined();
    expect(parsed?.queues["bef821fda5be3ffe"]?.map((i) => i.id)).toEqual(["q-mye54f4o-glypoh"]);

    const reconciled = reconcileQueueEnvelopes([crossLeakedRaw as any], now);
    expect(reconciled.queues["0f371bf16d2d0898"]).toBeUndefined();
    expect(reconciled.queues["bef821fda5be3ffe"]?.map((i) => i.id)).toEqual(["q-mye54f4o-glypoh"]);

    // Verify BetterQueue & Gemini cross-conversation isolation contracts in source
    const baseDir = dirname(fileURLToPath(import.meta.url));
    const bqSrc = readFileSync(resolve(baseDir, "./index.ts"), "utf8");
    const gmSrc = readFileSync(resolve(baseDir, "../gemini/index.ts"), "utf8");

    expect(gmSrc).toContain("isNewPromotion");
    expect(bqSrc).toContain("originConvKey:");
    expect(bqSrc).toContain("originWriterId: writerId");
    expect(bqSrc).toContain("adoptedNewKey = null;");
    expect(bqSrc).toContain('k === "betterQueue:queues"');
    expect(bqSrc).toContain("addedLegacyTombstones = true");
    expect(bqSrc).toContain("const flushPendingSaveOnUnload = () => {\n      if (save.pending()) {");
    expect(bqSrc).toContain("const isStillTargetRoute = (): boolean =>");
  });
});
