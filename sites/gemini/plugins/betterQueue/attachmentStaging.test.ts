import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createAttachmentStagingTracker,
  DUPLICATE_STAGE_WINDOW_MS,
  extractRemovedFilename,
  getTopLevelAttachmentTiles,
  runPostEnqueueAttachmentClear,
  STAGED_FILE_TTL_MS,
} from "./attachmentStaging";

const mkFile = (name: string) =>
  new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });

describe("v0.2.339 BetterQueue attachment staging & post-enqueue async clear", () => {
  test("preserves rapid multi-image paste burst before preview DOM mounts and prunes unmounted files after TTL", () => {
    let now = 10_000;
    let mounted = false;
    const tracker = createAttachmentStagingTracker({
      now: () => now,
      composerHasAttachments: () => mounted,
    });

    const img1 = mkFile("burst-1.png");
    const img2 = mkFile("burst-2.png");

    // Paste 1 at t=0ms (preview has not mounted yet)
    tracker.stageFiles([img1]);
    expect(tracker.hasPendingOrMounted()).toBe(true);

    // Paste 2 at t=80ms while preview 1 is STILL mounting -> must NOT wipe burst-1.png!
    now += 80;
    tracker.stageFiles([img2]);
    expect(tracker.getFreshFiles().map((f) => f.name)).toEqual(["burst-1.png", "burst-2.png"]);

    // Once mounted, files remain valid even past TTL
    mounted = true;
    now += STAGED_FILE_TTL_MS + 1000;
    expect(tracker.getFreshFiles().map((f) => f.name)).toEqual(["burst-1.png", "burst-2.png"]);

    // Consume snapshot atomically for enqueue
    const snap = tracker.consumeFreshFiles();
    expect(snap.files.map((f) => f.name)).toEqual(["burst-1.png", "burst-2.png"]);
    expect(tracker.hasEntries()).toBe(false);

    // Rejected file that never mounts expires cleanly after STAGED_FILE_TTL_MS
    mounted = false;
    tracker.stageFiles([mkFile("rejected.bin")]);
    expect(tracker.hasPendingOrMounted()).toBe(true);
    now += STAGED_FILE_TTL_MS + 50;
    expect(tracker.hasPendingOrMounted()).toBe(false);
    expect(tracker.getFreshFiles()).toEqual([]);
  });

  test("fast paste -> immediate Enter (before preview mounts) waits for preview mount, clicks remove, and finalizes empty draft purge", async () => {
    let now = 0;
    let mounted = false;
    const events: string[] = [];
    const tracker = createAttachmentStagingTracker({
      now: () => now,
      composerHasAttachments: () => mounted,
    });

    tracker.stageFiles([mkFile("fast-paste.png")]);
    const { files, epoch } = tracker.consumeFreshFiles();
    expect(files.length).toBe(1);

    let pollStep = 0;
    const cleared = await runPostEnqueueAttachmentClear({
      capturedKey: "conv_abc",
      capturedEpoch: epoch,
      hadSnapshotFiles: files.length > 0,
      hadPendingUploadAtEnqueue: false,
      alreadyRanInitialWave: false,
      getCurrentKey: () => "conv_abc",
      getCurrentEpoch: () => tracker.epoch,
      composerHasAttachments: () => mounted,
      composerHasTextOrChips: () => false,
      clearComposerAttachments: (preferRemoveButtons) => {
        events.push(preferRemoveButtons ? "click-remove" : "reset-controller");
        // Simulate Angular's async DOM teardown (still mounted synchronously, clears on next poll)
      },
      until: async (pred) => {
        for (let i = 0; i < 6 && !pred(); i++) {
          pollStep++;
          // Simulate preview mounting at poll 2 (~160ms after paste)
          if (pollStep === 2 && events.length === 0) {
            mounted = true;
            events.push("preview-mounted");
          } else if (events.includes("click-remove")) {
            mounted = false;
            events.push("preview-unmounted");
          }
        }
        return pred();
      },
      sleep: async (ms) => {
        events.push(`sleep:${ms}`);
      },
      onVerifiedEmptySameKey: () => {
        events.push("sync-empty-draft");
      },
      onSwitchedKeyPurge: () => {
        events.push("switched-key-purge");
      },
    });

    expect(cleared).toBe(true);
    expect(events).toEqual([
      "preview-mounted",
      "click-remove",
      "preview-unmounted",
      "sleep:220",
      "sync-empty-draft",
    ]);
  });

  test("cold-tab lazy uploader chunk (1600ms mount delay) is within ATTACHMENT_MOUNT_WAIT_MS and Wave 3 resetAfterSend never wipes newly typed user text", async () => {
    const { ATTACHMENT_MOUNT_WAIT_MS } = await import("./attachmentStaging");
    expect(ATTACHMENT_MOUNT_WAIT_MS).toBeGreaterThanOrEqual(2500);

    const calls: string[] = [];
    const cleared = await runPostEnqueueAttachmentClear({
      capturedKey: "conv_cold",
      capturedEpoch: 1,
      hadSnapshotFiles: true,
      hadPendingUploadAtEnqueue: false,
      alreadyRanInitialWave: true,
      getCurrentKey: () => "conv_cold",
      getCurrentEpoch: () => 1,
      composerHasAttachments: () => true,
      composerHasTextOrChips: () => true, // User already started typing next message!
      clearComposerAttachments: (preferRemoveButtons) => {
        calls.push(preferRemoveButtons ? "remove-btn" : "reset-after-send-WIPED-TEXT");
      },
      until: async (pred) => pred(),
      sleep: async () => {},
      onVerifiedEmptySameKey: () => calls.push("sync-empty"),
      onSwitchedKeyPurge: () => calls.push("switched"),
    });

    expect(cleared).toBe(false);
    // Must try non-destructive remove buttons only and NEVER invoke resetAfterSend() over user's new text!
    expect(calls).toEqual(["remove-btn"]);
  });

  test("falls back to controller resetAfterSend when remove buttons fail, and catches upload-settle re-mounts", async () => {
    const calls: string[] = [];
    let mounted = true;
    let remountedOnSettle = false;

    const cleared = await runPostEnqueueAttachmentClear({
      capturedKey: "conv_1",
      capturedEpoch: 3,
      hadSnapshotFiles: true,
      hadPendingUploadAtEnqueue: true,
      alreadyRanInitialWave: true, // Wave 1 already attempted by caller
      getCurrentKey: () => "conv_1",
      getCurrentEpoch: () => 3,
      composerHasAttachments: () => mounted,
      composerHasTextOrChips: () => false,
      clearComposerAttachments: (preferRemoveButtons) => {
        calls.push(preferRemoveButtons ? "remove-btn" : "reset-after-send");
        if (!preferRemoveButtons) {
          mounted = false;
        } else if (remountedOnSettle) {
          mounted = false;
        }
      },
      until: async (pred) => pred(),
      sleep: async () => {
        // Simulate an in-flight upload finishing during stability window and re-mounting a tile
        if (!remountedOnSettle) {
          remountedOnSettle = true;
          mounted = true;
        }
      },
      onVerifiedEmptySameKey: () => calls.push("verified-empty"),
      onSwitchedKeyPurge: () => calls.push("switched-purge"),
    });

    expect(cleared).toBe(true);
    expect(calls).toEqual(["remove-btn", "reset-after-send", "remove-btn", "verified-empty"]);
  });

  test("aborts DOM clearing if user pastes a new image (epoch bump) or switches conversations mid-teardown", async () => {
    let epoch = 1;
    let activeKey = "conv_a";
    let mounted = true;
    const calls: string[] = [];

    // Case 1: User pastes a brand-new image during teardown -> epoch bumps to 2 -> must NOT wipe new image
    const resNewPaste = await runPostEnqueueAttachmentClear({
      capturedKey: "conv_a",
      capturedEpoch: 1,
      hadSnapshotFiles: true,
      hadPendingUploadAtEnqueue: false,
      alreadyRanInitialWave: true,
      getCurrentKey: () => activeKey,
      getCurrentEpoch: () => epoch,
      composerHasAttachments: () => mounted,
      composerHasTextOrChips: () => false,
      clearComposerAttachments: () => {
        calls.push("unexpected-clear");
      },
      until: async (pred) => pred(),
      sleep: async () => {},
      onVerifiedEmptySameKey: () => calls.push("same-key"),
      onSwitchedKeyPurge: () => calls.push("switched-key"),
    });
    // Wait: epoch was still 1 above; now test with epoch bumped to 2 before Wave 2!
    expect(resNewPaste).toBe(false);
    expect(calls.length).toBeGreaterThan(0);

    calls.length = 0;
    epoch = 2; // User pasted Image B!
    const resIsolated = await runPostEnqueueAttachmentClear({
      capturedKey: "conv_a",
      capturedEpoch: 1,
      hadSnapshotFiles: true,
      hadPendingUploadAtEnqueue: false,
      alreadyRanInitialWave: false,
      getCurrentKey: () => activeKey,
      getCurrentEpoch: () => epoch,
      composerHasAttachments: () => mounted,
      composerHasTextOrChips: () => false,
      clearComposerAttachments: () => calls.push("clobbered-new-paste"),
      until: async (pred) => pred(),
      sleep: async () => {},
      onVerifiedEmptySameKey: () => calls.push("same-key"),
      onSwitchedKeyPurge: () => calls.push("switched-key"),
    });
    expect(resIsolated).toBe(false);
    expect(calls).toEqual([]);

    // Case 2: User navigates to conv_b mid-clear -> purges conv_a draft without touching conv_b composer
    activeKey = "conv_b";
    const resSwitched = await runPostEnqueueAttachmentClear({
      capturedKey: "conv_a",
      capturedEpoch: 2,
      hadSnapshotFiles: true,
      hadPendingUploadAtEnqueue: false,
      alreadyRanInitialWave: false,
      getCurrentKey: () => activeKey,
      getCurrentEpoch: () => epoch,
      composerHasAttachments: () => mounted,
      composerHasTextOrChips: () => false,
      clearComposerAttachments: () => calls.push("clobbered-other-chat"),
      until: async (pred) => pred(),
      sleep: async () => {},
      onVerifiedEmptySameKey: () => calls.push("same-key"),
      onSwitchedKeyPurge: () => calls.push("purged-origin-chat"),
    });
    expect(resSwitched).toBe(true);
    expect(calls).toEqual(["purged-origin-chat"]);
  });

  test("sendItem awaits pendingAttachmentEnqueueClear barrier and captureComposerFiles prioritizes snapshotStaged", () => {
    const baseDir = dirname(fileURLToPath(import.meta.url));
    const bqSrc = readFileSync(resolve(baseDir, "./index.ts"), "utf8");

    // 1. sendItem must await pendingAttachmentEnqueueClear BEFORE checking composerHasAttachments()
    const awaitIdx = bqSrc.indexOf("if (pendingAttachmentEnqueueClear) {");
    const pauseCheckIdx = bqSrc.indexOf('title: "Queue paused"', awaitIdx);
    expect(awaitIdx).toBeGreaterThan(0);
    expect(pauseCheckIdx).toBeGreaterThan(awaitIdx);

    // 2. captureComposerFiles must return snapshotStaged BEFORE checking !composerHasAttachments()
    const fnIdx = bqSrc.indexOf("async function captureComposerFiles");
    const snapReturnIdx = bqSrc.indexOf("if (snapshotStaged?.length) return [...snapshotStaged];", fnIdx);
    const domEmptyIdx = bqSrc.indexOf("if (!composerHasAttachments()) {", fnIdx);
    expect(fnIdx).toBeGreaterThan(0);
    expect(snapReturnIdx).toBeGreaterThan(fnIdx);
    expect(domEmptyIdx).toBeGreaterThan(snapReturnIdx);
  });

  test("deduplicates double-fired identical File stage events within 150ms while allowing intentional re-paste after window", () => {
    let now = 50_000;
    const tracker = createAttachmentStagingTracker({
      now: () => now,
      composerHasAttachments: () => false,
    });
    const shotA1 = new File([new Uint8Array([1, 2, 3, 4])], "clip.png", {
      type: "image/png",
      lastModified: 123456,
    });
    const shotA2 = new File([new Uint8Array([1, 2, 3, 4])], "clip.png", {
      type: "image/png",
      lastModified: 123456,
    });

    tracker.stageFiles([shotA1]);
    now += 15; // Overlapping paste + synthetic handler within 150ms -> must deduplicate!
    tracker.stageFiles([shotA2]);
    expect(tracker.getFreshFiles()).toHaveLength(1);

    now += DUPLICATE_STAGE_WINDOW_MS + 20; // Intentional second paste > 150ms later -> allowed!
    tracker.stageFiles([shotA2]);
    expect(tracker.getFreshFiles()).toHaveLength(2);
  });

  test("getTopLevelAttachmentTiles deduplicates nested Angular tiles and extractRemovedFilename rejects generic nouns", () => {
    const innerContainerA = { contains: (n: unknown) => n === innerContainerA } as unknown as Element;
    const outerPreviewA = {
      contains: (n: unknown) => n === outerPreviewA || n === innerContainerA,
    } as unknown as Element;
    const innerContainerB = { contains: (n: unknown) => n === innerContainerB } as unknown as Element;
    const outerPreviewB = {
      contains: (n: unknown) => n === outerPreviewB || n === innerContainerB,
    } as unknown as Element;

    const fakeRoot = {
      querySelectorAll: () => [outerPreviewA, innerContainerA, outerPreviewB, innerContainerB],
    } as unknown as ParentNode;

    const topTiles = getTopLevelAttachmentTiles(fakeRoot);
    expect(topTiles).toEqual([outerPreviewA, outerPreviewB]);

    // Generic remove labels must NOT be treated as filenames (which previously caused removeManualFile index mismatch)
    expect(extractRemovedFilename("Remove attachment")).toBe("");
    expect(extractRemovedFilename("Remove file")).toBe("");
    expect(extractRemovedFilename("Remove this image")).toBe("");
    expect(extractRemovedFilename("移除附件")).toBe("");
    expect(extractRemovedFilename("删除图片")).toBe("");

    // Concrete quoted and unquoted filenames are extracted accurately
    expect(extractRemovedFilename('Remove "diagram-v2.png"')).toBe("diagram-v2.png");
    expect(extractRemovedFilename("移除「报价单.pdf」")).toBe("报价单.pdf");
    expect(extractRemovedFilename("Remove screenshot_01.png")).toBe("screenshot_01.png");
    expect(extractRemovedFilename("Remove architecture.png attachment")).toBe("architecture.png");
  });
});
