/**
 * Stateful attachment staging & async post-enqueue clear coordinator for `BetterQueue`.
 *
 * Solves four real-world Gemini composer races across Legacy Angular (`<uploader-file-preview>`)
 * and Neon Island (`AttachmentTray` inside `React.lazy` `<Suspense fallback={null}>`):
 * 1. Delayed preview mount (`135..350ms` after `paste` / `drop` / `change`) where `composerHasAttachments()`
 *    is still `false` when the user presses `Enter` / `Alt+Enter` or pastes a second image.
 * 2. Expired rejected-upload cleanup (`STAGED_FILE_TTL_MS`) so rejected files do not linger forever.
 * 3. Async DOM teardown (`20..200ms` after clicking `.gem-attachment-close-button` or `React.startTransition`
 *    in `resetAfterSend()`), requiring mount-wait + multi-wave clear + post-clear stability check +
 *    `stagingEpoch` isolation so a newer paste or chat switch is never clobbered.
 * 4. `pendingClear` barrier so `gemini:response-end` -> `sendItem` awaits an in-flight enqueue clear
 *    instead of falsely pausing the queue with `"Clear or send your draft attachment"`.
 */

export const STAGED_FILE_TTL_MS = 4500;
export const DUPLICATE_STAGE_WINDOW_MS = 150;
export const ATTACHMENT_MOUNT_WAIT_MS = 2800;
export const ATTACHMENT_POST_CLEAR_STABLE_MS = 220;

export const ATTACHMENT_TILE_CANDIDATE_SEL =
  "[data-testid='attachment-tile'], [data-test-id='attachment-tile'], uploader-file-preview, user-query-file-preview, .uploaded-file-preview, .file-preview-container";

const GENERIC_ATTACHMENT_NOUN_RE =
  /^(?:(?:this|the|attached|uploaded|selected|staged|current)\s+)?(?:attachment|attachments|file|files|image|images|photo|photos|picture|pictures|media|item|items|document|documents|附件|檔案|文件|图片|圖片|相片|照片|項目|项目)$/i;

/**
 * Return only outer/top-level attachment preview tile containers inside `root`,
 * deduplicating nested structures such as Legacy Angular
 * `<uploader-file-preview><div class="file-preview-container">...</div></uploader-file-preview>`
 * so tile indices (`clickedIdx`) always match 1:1 with staged files.
 */
export function getTopLevelAttachmentTiles(root: ParentNode | null | undefined): Element[] {
  if (!root || typeof root.querySelectorAll !== "function") return [];
  const candidates = Array.from(root.querySelectorAll(ATTACHMENT_TILE_CANDIDATE_SEL));
  if (candidates.length <= 1) return candidates;
  return candidates.filter((el) => !candidates.some((other) => other !== el && other.contains(el)));
}

/**
 * Extract a concrete filename from a remove-button `aria-label`, returning `""`
 * when the label only names a generic noun (e.g. `"Remove attachment"`, `"Remove file"`,
 * `"移除附件"`) so callers fall back to positional tile index matching.
 */
export function extractRemovedFilename(ariaLabel: string | null | undefined): string {
  const aria = (ariaLabel ?? "").trim();
  if (!aria) return "";
  const quoted = /[“"「『]([^”"」』]+)[”"」』]/.exec(aria)?.[1]?.trim();
  if (quoted && !GENERIC_ATTACHMENT_NOUN_RE.test(quoted)) {
    return quoted;
  }
  const unquoted =
    /^(?:remove|delete|clear|dismiss|unattach|移除|删除|刪除|清除|取消附加)\s+(.+)$/i.exec(aria)?.[1]?.trim() ?? "";
  if (!unquoted || GENERIC_ATTACHMENT_NOUN_RE.test(unquoted)) {
    return "";
  }
  const stripped = unquoted.replace(/\s+(?:attachment|file|image|photo|附件|檔案|文件|图片|圖片)$/i, "").trim();
  if (!stripped || GENERIC_ATTACHMENT_NOUN_RE.test(stripped)) {
    return "";
  }
  return stripped;
}

export interface StagedFileEntry {
  file: File;
  stagedAt: number;
  epoch: number;
}

export interface AttachmentStagingTrackerOptions {
  now?: () => number;
  composerHasAttachments: () => boolean;
  ttlMs?: number;
}

export interface AttachmentStagingTracker {
  readonly epoch: number;
  stageFiles: (incoming: readonly File[]) => number;
  getFreshFiles: () => File[];
  consumeFreshFiles: () => { files: File[]; epoch: number };
  hasPendingOrMounted: () => boolean;
  hasEntries: () => boolean;
  removeManualFile: (opts: { removedName?: string; clickedIdx?: number }) => void;
  clearIfUnmounted: () => void;
  resetOnNavigation: () => number;
}

export function createAttachmentStagingTracker(
  opts: AttachmentStagingTrackerOptions,
): AttachmentStagingTracker {
  const nowFn = opts.now ?? (() => Date.now());
  const ttlMs = opts.ttlMs ?? STAGED_FILE_TTL_MS;
  let entries: StagedFileEntry[] = [];
  let currentEpoch = 0;

  const pruneExpiredUnmounted = (ts = nowFn()) => {
    if (!entries.length) return;
    if (opts.composerHasAttachments()) return;
    entries = entries.filter((entry) => ts - entry.stagedAt < ttlMs);
  };

  return {
    get epoch() {
      return currentEpoch;
    },
    stageFiles(incoming: readonly File[]): number {
      const valid = incoming.filter(Boolean);
      if (!valid.length) return currentEpoch;
      const ts = nowFn();
      pruneExpiredUnmounted(ts);
      const deduped: File[] = [];
      for (const file of valid) {
        const isRecentDup = entries.some(
          (e) =>
            ts - e.stagedAt >= 0 &&
            ts - e.stagedAt <= DUPLICATE_STAGE_WINDOW_MS &&
            (e.file === file ||
              (e.file.name === file.name &&
                e.file.size === file.size &&
                e.file.type === file.type &&
                e.file.lastModified === file.lastModified)),
        );
        if (!isRecentDup && !deduped.includes(file)) {
          deduped.push(file);
        }
      }
      if (!deduped.length) return currentEpoch;
      currentEpoch += 1;
      for (const file of deduped) {
        entries.push({ file, stagedAt: ts, epoch: currentEpoch });
      }
      return currentEpoch;
    },
    getFreshFiles(): File[] {
      pruneExpiredUnmounted();
      return entries.map((e) => e.file);
    },
    consumeFreshFiles(): { files: File[]; epoch: number } {
      pruneExpiredUnmounted();
      const files = entries.map((e) => e.file);
      entries = [];
      return { files, epoch: currentEpoch };
    },
    hasPendingOrMounted(): boolean {
      if (opts.composerHasAttachments()) return true;
      pruneExpiredUnmounted();
      return entries.length > 0;
    },
    hasEntries(): boolean {
      pruneExpiredUnmounted();
      return entries.length > 0;
    },
    removeManualFile({ removedName, clickedIdx }): void {
      if (!opts.composerHasAttachments()) {
        entries = [];
        return;
      }
      if (removedName) {
        const nameIdx = entries.findIndex((e) => e.file.name === removedName);
        if (nameIdx >= 0) {
          entries.splice(nameIdx, 1);
          return;
        }
      }
      if (typeof clickedIdx === "number" && clickedIdx >= 0 && clickedIdx < entries.length) {
        entries.splice(clickedIdx, 1);
      }
    },
    clearIfUnmounted(): void {
      pruneExpiredUnmounted();
    },
    resetOnNavigation(): number {
      entries = [];
      currentEpoch += 1;
      return currentEpoch;
    },
  };
}

export interface PostEnqueueAttachmentClearDeps {
  capturedKey: string;
  capturedEpoch: number;
  hadSnapshotFiles: boolean;
  hadPendingUploadAtEnqueue: boolean;
  alreadyRanInitialWave?: boolean;
  getCurrentKey: () => string | null;
  getCurrentEpoch: () => number;
  composerHasAttachments: () => boolean;
  composerHasPendingUpload?: () => boolean;
  composerHasTextOrChips: () => boolean;
  clearComposerAttachments: (preferRemoveButtons: boolean) => void;
  until: (pred: () => boolean, timeoutMs: number) => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
  onVerifiedEmptySameKey: () => void;
  onSwitchedKeyPurge: () => void;
  mountWaitMs?: number;
  stableWaitMs?: number;
}

/**
 * Wait for delayed preview mount (if queued immediately after paste), run multi-wave
 * remove-button + controller-reset clearing while honoring epoch/route isolation,
 * verify stability across upload completion, and finalize draft-cache purging.
 */
export async function runPostEnqueueAttachmentClear(
  deps: PostEnqueueAttachmentClearDeps,
): Promise<boolean> {
  const mountWaitMs = deps.mountWaitMs ?? ATTACHMENT_MOUNT_WAIT_MS;
  const stableWaitMs = deps.stableWaitMs ?? ATTACHMENT_POST_CLEAR_STABLE_MS;
  const canTouchCurrentComposer = () =>
    deps.getCurrentEpoch() === deps.capturedEpoch && deps.getCurrentKey() === deps.capturedKey;

  // 1. If user queued within 0..350ms of paste before the preview tile mounted, wait for mount first
  // so the tile cannot appear after our clear routine exits and remain orphaned in the composer.
  if (deps.hadSnapshotFiles && !deps.composerHasAttachments() && canTouchCurrentComposer()) {
    await deps.until(
      () => !canTouchCurrentComposer() || deps.composerHasAttachments(),
      mountWaitMs,
    );
  }

  // 2. If an upload skeleton is still in-flight before its interactive remove button mounts,
  // wait briefly for the pending upload state to settle, then run remove-button clearing.
  if (deps.composerHasPendingUpload?.() && canTouchCurrentComposer()) {
    await deps.until(
      () => !canTouchCurrentComposer() || !deps.composerHasPendingUpload!(),
      1200,
    );
  }
  const removeWaveTimeouts = deps.alreadyRanInitialWave ? [480] : [360, 240];
  for (const waveTimeoutMs of removeWaveTimeouts) {
    if (!canTouchCurrentComposer() || !deps.composerHasAttachments()) break;
    deps.clearComposerAttachments(true);
    await deps.until(
      () => !canTouchCurrentComposer() || !deps.composerHasAttachments(),
      waveTimeoutMs,
    );
  }

  // 4. Wave 3: Fallback to Neon Island imperative resetAfterSend() if remove buttons did not clear
  // (only when the user has not started typing a new draft into the editor).
  if (canTouchCurrentComposer() && deps.composerHasAttachments() && !deps.composerHasTextOrChips()) {
    deps.clearComposerAttachments(false);
    await deps.until(
      () => !canTouchCurrentComposer() || !deps.composerHasAttachments(),
      360,
    );
  }

  // 5. Post-clear stability check when an upload or fast paste was in-flight at enqueue time.
  if (
    (deps.hadSnapshotFiles || deps.hadPendingUploadAtEnqueue) &&
    canTouchCurrentComposer() &&
    !deps.composerHasAttachments() &&
    stableWaitMs > 0
  ) {
    await deps.sleep(stableWaitMs);
    if (canTouchCurrentComposer() && deps.composerHasAttachments()) {
      deps.clearComposerAttachments(true);
      await deps.until(
        () => !canTouchCurrentComposer() || !deps.composerHasAttachments(),
        260,
      );
      if (canTouchCurrentComposer() && deps.composerHasAttachments() && !deps.composerHasTextOrChips()) {
        deps.clearComposerAttachments(false);
        await deps.until(
          () => !canTouchCurrentComposer() || !deps.composerHasAttachments(),
          260,
        );
      }
    }
  }

  if (deps.getCurrentKey() !== deps.capturedKey) {
    deps.onSwitchedKeyPurge();
    return true;
  }
  if (deps.getCurrentEpoch() !== deps.capturedEpoch) {
    return false;
  }
  const cleared = !deps.composerHasAttachments();
  if (cleared && !deps.composerHasTextOrChips()) {
    deps.onVerifiedEmptySameKey();
  }
  return cleared;
}
