## 0.2.317

- **Cut Startup & Conversation Style-Recalculation Lag Across Gemini Web (`ThinkingPanel`, `Settings`, `NoStarters`, `ChatListStatus`, `ChatBar`, `Cleaner`, `NoSidebarIdentity`, `CustomSidebarIdentity`, `PreferTask`, `CompactRightSidebar`, `CustomGreeting`, `ConnectorIcons`, `Gemini Core`)**:
  - **Eliminate High-Cost `:has(...)` & Substring Universal CSS Rules**: Strip `[class*="..." i]` pseudo-element rules and nested `:has(...)` expansions from `ThinkingPanel`, lazy-load the 481-line `settings.css` modal stylesheet on first open while booting with a lightweight `:has()`-free sidenav launcher sheet, replace `body:has(.ggpp-cls-native-menu)` and `form > div:has(.ggpp-chatbar:not(:empty))` with direct class/attribute toggles (`body.ggpp-cls-menu-open`, `[data-ggpp-has-chatbar="1"]`), replace `:has()` sidebar footer selectors in `NoSidebarIdentity` and `CustomSidebarIdentity` (skipping `CustomSidebarIdentity` entirely at default settings), and scope `NoStarters` (`media="not all"` outside zero-state) and `Cleaner` promo rules.
  - **Remove Hot-Path Reflows & Redundant Watcher Queries**: Batch `gemini.watch` scans by unique selector while gating `:has()` user-turn probes behind `:has()`-free fast checks, add a direct `[jslog^="370080;"]` fast path and avoid `.innerText` reflows on icon buttons in `PreferTask`, pre-filter DOM signals before `getBoundingClientRect()` in `CompactRightSidebar`, and cache `CustomGreeting` computed typography.
- **Fix Text-Only Queue Persistence Across Reloads & Prevent Sudden Queue Panel Disappearance (`BetterQueue`, `BetterNavigator`, `Gemini Core`, `DOM`)**:
  - **Immediate Queue Persistence & Cold-Reload Guard**: Add `.flush()` / `.pending()` to `debounce()`, persist queue updates synchronously on `setList` and `new -> <id>` conversation adoption, flush pending queue writes on `pagehide` / `beforeunload` / cleanup, and guard cold-restored text-only items against premature auto-send draining during initial page-load hydration.
  - **Stop Offscreen or In-Stream Inline Previews From Hiding `.ggpp-q`**: Require positive dimensions and active viewport intersection in `chipLooksOpenFromDom()` so scrolled-off historical `<inline-preview>` / `<immersive-entry-chip>` cards never lock `body.ggpp-immersive-open` on, re-sync immersive state on scroll in `BetterNavigator`, keep `.ggpp-q` visible whenever the chat composer is uncovered (`[data-ggpp-composer-clear="1"]`), and self-heal `visibility: hidden` composer transitions in `BetterQueue`.
- **Clear Staged Image Previews Cleanly After `Enter` Submit on Neon Island & Legacy Angular UI (`Gemini Core`, `AutoConnectors`, `CustomInstructions`)**:
  - Prioritize explicit remove labels and `<mat-icon>` `fonticon` / `data-mat-icon-name` (`close` / `cancel`) before add/upload/attach/preview exclusions so buttons like `"Remove attachment"`, `"Cancel upload"`, localized CJK remove-attachment labels, and icon-only `<uploader-file-preview>` / `.attachment-preview-wrapper` close controls are never skipped, clear residual staged attachments after `1650ms` even when the composer retains focus (`postSendUserReengaged`), and tolerate `new -> <id>` route promotion across post-send attachment cleanup timers.
- **Render Connector Icons on Legacy Angular UI MCP Confirmation Cards (`ConnectorIcons`)**:
  - Upgrade `collectConfirmationCards()` ancestor resolution from inner prompt/button wrappers to the outer card container holding the connector header (e.g. `Tabbit MCP`), expand explicit consent-card and `[role="button"]` selectors plus `MutationObserver` fast-peeks, tolerate decorative inline wrapper children and hidden `0x0` placeholder images in `findConfirmationCardTitleTarget()`, and retry once when Angular binds the card header title one tick after action buttons.
- **Align Model `MessageTimestamps` With Centered Thinking Headers Without Top-Left Drift (`MessageTimestamps`)**:
  - Filter StyleX and Angular visually-hidden screen-reader ancestor wrappers (`clip: rect(0,0,0,0)`, `clip-path: inset(50%)`, `<= 2px` `overflow: hidden`, `[class*="screen-reader" i]`) in `resolveFirstVisibleTextStart()`, expand centered thinking-column anchors across `structured-thinking-card`, `spark-thinking-steps`, `chat-turn-thinking`, and `model-thoughts`, batch layout reads before `data-ggpp-ts` writes in `relabel()`, watch thinking-card mounts and scroller width resizes, and self-heal cleared or `0px` `--ggpp-ts-start` values in the settled guard.

## 0.2.316

- **Redesign Import Settings Modal Around Material 3 Tonal Elevation & Zero-Slop Hierarchy (`Settings`, `Backup`)**:
  - **Single Unified Tonal Card**: Combine the backup snapshot overview (`Backup snapshot` + `YYYY-MM-DD` recessed badge + readable metadata line) and all diff sections (`Turns on`, `Turns off`, `Plugin settings`, `Configuration data`, `Skipped invalid values`) inside ONE elevated `var(--ggpp-surface)` container with hairline dividers, eliminating both the flat unstyled look of `v0.2.315` and the multi-box KPI/dot clutter of `v0.2.312`.
  - **Crisp M3 Dialog Proportions & Accessible Contrast**: Use a `24px` Material 3 dialog radius, `600 18px/24px` headline (overriding the oversized thin default), flush-left recessed `var(--ggpp-bg)` monospace tokens (`8px` radius), and WCAG-legible `>= 12px` typography throughout.

## 0.2.315

- **Rewrite Import Settings Modal With Clean Hairline Key-Value Layout (`Settings`, `Backup`)**:
  - **Revert Dashboard Cards & Rewrite Directly on Modal Surface**: Replace the nested KPI grid and decorated cards from `v0.2.312`–`v0.2.314` with an understated, changelog-toast-aligned layout: a single summary lead with an inline monospace date pill (`2026-12-29`) and dot-separated metadata line, a crisp 2-column hairline key-value diff list (`Turns on`, `Turns off`, `Plugin settings`, `Config data`, `Skipped invalid`) using neutral inline monospace code tokens (`.ggpp-import-code`), and a clean hairline-divided footer with vertically centered undo hint and primary `Import` action.

## 0.2.314

- **Refine Import Settings Modal Metrics Alignment & Flush-Left Diff Sheet (`Settings`, `Backup`)**:
  - **Label-Top Inline-Unit Metric Strip**: Put each metric's label on top with its tabular number and inline unit on a single clean baseline (`Plugins`: `16 / 69`, `Settings`: `0 unchanged` / `45 changed`, `Themes`: `0` / `+ Quick CSS`), and give `Plugin data` its own 4th column (`11 stored`) instead of squeezing it under `Themes`.
  - **Flush-Left Chips & Clean Status Dots**: Remove the radio-button-like halo on status dots and remove the left indent gutter on `.ggpp-import-chips` so chips align flush-left with section headers; vertically center the footer undo hint with the `Cancel` and `Import` buttons.

## 0.2.313

- **Preserve Multiline Line Breaks Without Duplication in Legacy Angular Quill Composer (`Gemini Core`)**:
  - **Emit Canonical `<p>` Blocks Directly for Multiline Quill Writes**: Skip `execCommand("insertText")` whenever writing multiline text (`\n`) into `.ql-editor` and build separate `<p>` paragraphs synchronously (`ed.append(...paragraphs)` after mention chips, `ed.replaceChildren(...paragraphs)` on full replacement, `<p><br></p>` for blank lines). This eliminates both Chrome `execCommand` `<br>`-stripping (which collapsed newlines) and async `paste` races (which duplicated the prompt body).
- **Eliminate `:has()` Selectors on Import Settings Modal (`Settings`)**:
  - Replace the 6 `.ggpp-modal:has([data-ggpp-import-preview])` CSS rules with a direct `.ggpp-modal.ggpp-import-modal` class added on modal creation, removing unnecessary style-recalculation invalidation overhead on page load.

## 0.2.312

- **Fix Duplicate Message Body on Send in Legacy Angular Quill Composer (`Gemini Core`, `AutoConnectors`)**:
  - **Keep Quill Multiline Writes Strictly Synchronous**: Remove the `v0.2.308` async `ClipboardEvent("paste")` dispatch on `.ql-editor` (which raced with `AutoConnectors`'s `waitUntil` retry loop and caused the message body to be appended twice), relying solely on synchronous `execCommand("insertText")` plus the fixed separate-`<p>` fallback (which still preserves all newlines and blank lines).
  - **Prevent Duplicate Append on Retry (`AutoConnectors`)**: Before firing the `skipPaste: true` retry in `bindLexicalConnectors()`, verify the editor does not already contain the message body so a slow or whitespace-normalized first write can never duplicate the prompt.
- **Overhaul Import Settings Confirmation Modal Layout & Visual Polish (`Settings`, `Backup`)**:
  - **Segmented 3-Column KPI Bar & Unified Grouped Sheet**: Replace stacked boxes with a 3-column metric strip (`Plugins`, `Settings`, `Themes` with tabular monospace numbers), a single scrollable grouped changes sheet with `1px` hairline dividers and semantic-tinted chips (`Turns on`, `Turns off`, `Configuration data`, `Skipped invalid values`), and an integrated footer bar placing `"You can undo the import afterwards."` opposite the `Cancel` / primary `Import` buttons.

## 0.2.311

- **Redesign Import Settings Confirmation Modal to Match Update Toast Aesthetics (`Settings`, `Backup`)**:
  - **Structured Hero Summary & Diff Cards**: Replace the plain paragraph wall in the `"Import settings?"` modal with a changelog-toast-aligned layout featuring a top summary card (`exported YYYY-MM-DD` monospace badge + metric pills for plugins, themes, Quick CSS, and plugin data), semantic diff rows with glowing status dots (`Turns on`, `Turns off`, `Plugin settings`, `Configuration data`, and warning-accented `Skipped invalid values`), monospace inline-code chips (`+N more` overflow), a divided undo hint footer, and a filled primary `Import` action button.

## 0.2.310

- **Reduce Startup Hydration Overhead on Legacy Angular & Long Conversations (`TaskThinking`, `MessageTimestamps`)**:
  - **Defer `TaskThinking` DOM Observer & Stop Legacy Polling Early**: Wait for `DOMContentLoaded` (`document.body`) before attaching `TaskThinking`'s `MutationObserver` instead of scanning every `<script>`/`<style>`/`<link>` node during `readyState === "loading"`, fast-skip leaf text/SVG/code nodes before calling `matches()`/`querySelector()`, and stop the `50ms` bridge poll and `100ms` Relay submenu poll immediately once Legacy Angular UI (`input-area-v2` / `.ql-editor` without `[data-chat-island-root]`) is detected.
  - **Avoid Per-Turn `offsetWidth` Reflows in `MessageTimestamps` Settled Guard**: Check `offsetWidth` on a single representative turn instead of every `model-response` every 2 seconds while still verifying missing live `--ggpp-ts-start` inline styles across all turns.

## 0.2.309

- **Fix Post-Send Composer Freeze After Sending Messages With Images on Legacy Angular UI (`Gemini Core`, `AutoConnectors`, `CustomInstructions`)**:
  - **Ignore Cloned `uploader-file-preview` Inside `[data-ggpp-silent-mask]`**: `composerHasStagedAttachments()` previously called `scope.querySelector("uploader-file-preview, ...")` without filtering out `[data-ggpp-silent-mask]` clones mounted inside `input-container` during `beginSilentComposer("send")`. Even after Gemini cleared the real attachment preview, `hasResidualAttachments()` stayed stuck at `true`, stalling post-send acceptance/unmask loops for 2.4s–8s+ (and risking rollback/re-injection of the draft text).
  - **Exclude Image Edit/Annotate Buttons in `clearComposerStagedAttachments()`**: Add `edit`, `annotate`, `draw`, `crop`, and `preview` patterns to `ATTACHMENT_EXCLUDE_ACTION_RE` so residual attachment cleanup only clicks remove/cancel buttons.

## 0.2.308

- **Preserve Multiline Line Breaks When Appending Text After Mention Chips in Legacy Angular Quill Composer (`Gemini Core`, `AutoConnectors`)**:
  - **Emit Separate `<p>` Blocks Instead of `<br>` Inside `lastPara`**: When `setEditorElementText()` falls back to DOM insertion on Legacy Angular's `.ql-editor` after native `@Connector` chips, Quill's MutationObserver strips `<br>` elements inside non-empty `<p>` blocks, collapsing multiline messages onto a single line without spaces. Now emit separate `<p>` paragraphs for every newline boundary (preserving leading newlines and blank lines as `<p><br></p>`) while keeping single-line inline appends inside `lastPara`.
  - **Prefer Native `ClipboardEvent("paste")` for Multiline Quill Writes**: Dispatch `text/plain` `ClipboardEvent("paste")` before `execCommand("insertText")` for multiline writes on `.ql-editor` (unless `skipPaste` is set), allowing Quill's native Clipboard module to convert every `\n` directly into proper paragraph blocks.

## 0.2.307

- **Fix Misaligned Timestamps When Angular Clears Inline Styles or Resizes Without Window Resize (`MessageTimestamps`)**:
  - **Replace `v0.2.306` With Live Inline-Style & Layout-Drift Verification**: In `setStyleVar()`, check `el.style.getPropertyValue(prop)` before trusting `styleCache` so Angular/React re-renders that wipe `style=""` cannot leave `--ggpp-ts-start` stuck at `0px`. In `computeAnchorAlignment()` and the settled `setInterval` guard, bypass cached entries whenever a thinking block has a stale `0px` offset, a host element's `offsetWidth` changed (e.g. sidebar toggle without `window.resize`), or `--ggpp-ts-start` is missing from live inline styles.
  - **Align Centered Legacy Angular `<spark-thinking-steps>`**: Check centered `<spark-thinking-steps>` / `.thinking-header` before full-width `.markdown` wrappers in `resolveModelTimestampStart()` and include `spark-thinking-steps` in `THINKING_HEADER_LABEL_ANCESTOR_SEL`.

## 0.2.305

- **Prevent Legacy Angular UI From Reverting the Selected Model After Inline Edit Submit (`TaskThinking`, `BetterModeSelect`)**:
  - **Replace `v0.2.304` With Pre-Submit Immutable Model Snapshot (`TaskThinking`)**: Live client-side tracing showed Legacy Angular UI sends stale `field 15` (`modeCategory`) on edit-resend AND mutates `bard-mode-menu-button` back to the edited turn's original model ~200ms after clicking Update (without waiting for any server response). Capture an immutable snapshot of the composer's selected model on `pointerdown`/`click`/`Ctrl+Enter` of the inline edit submit button (before Angular's revert) and reconcile `x-goog-ext-525001261-bin` (`field 15` & `field 5`) strictly against that snapshot across `ProcessSession` and `StreamGenerate`, leaving normal sends and "Redo with different model" untouched.
  - **Restore Composer Picker If Angular Reverts It Post-Edit (`BetterModeSelect`)**: Watch `bard-mode-switcher` for 2.5s after an inline edit submit on Legacy Angular UI; if Angular flips the picker away from the model the user selected before submitting, silently restore it via `pickModelAndThinkingImpl()` (cancelled immediately if the user manually clicks the picker or a pinned chip).

## 0.2.303

- **Align Legacy Angular Task Thinking Level Submenu 1:1 With Native `gem-menu` Styling (`TaskThinking`)**:
  - **Match Native Typography, Geometry & Left-Aligned Checkmarks**: Apply `"Google Sans Flex", "Google Sans", "Helvetica Neue", Roboto, sans-serif` (`13px / 17px`, weight `400`) across the trigger row, badge, and submenu options; align the `Thinking level` trigger row with a `20px` leading spacer, `36px` height, `12px` radius, and zero border; style the flyout `<gem-menu>` with `20px` border-radius, `8px` padding, borderless surface inherited from the parent `<gem-menu>`, left-side `20px` checkmark column (`52px` row height), and transparent selected background matching Gemini's native Chat-mode thinking submenu.

## 0.2.302

- **Fix Legacy Angular UI Task-Mode Thinking Level Submenu & Trigger Badge (`TaskThinking`, `BetterModeSelect`)**:
  - **Detect Existing Task Conversations & Avoid `.popover-menu` Overflow Clipping (`TaskThinking`)**: Replaced the reverted `v0.2.301` implementation by detecting Legacy Task mode both on the New Chat home page (`chat-spark-toggle` `data-value="40"`) and inside existing Task conversations (where `chat-spark-toggle` is unmounted, via `<spark-thinking-steps>` and Task-only `<gem-menu>` options without `Auto`), mounting the flyout `Thinking level` (`Low` / `Medium` / `High`) submenu on `document.body` with `position: fixed` so `.popover-menu { overflow: auto }` never clips it, placing the active level badge inside `[data-test-id='logo-pill-label-container']`, using userscript `document` instead of page-realm `w.document` for Firefox Xray safety, and never dropping `gem-menu` / `bard-mode-option-*` mutations under observer throttling.
  - **Complete Legacy Angular Thinking Submenu & Level Detection Parity (`BetterModeSelect`)**: Match Legacy `<gem-menu-item value="thinking_level">` and `TaskThinking`-restored items in `isThinkingLevelMenuOption()` and `findThinkingSubmenuTriggerEl()`, read `data-ggpp-thinking-level` in `extractTriggerThinkingLevel()`, capture `previousThinkingLevel` from checked submenu radios when the trigger omits a level suffix, and prevent Task-mode switches from poisoning `menuSupportsThinkingSubmenu`.

## 0.2.300

- **Verify Rollback Draft Restoration on Legacy Angular `.ql-editor` (`AutoConnectors`)**:
  - **Extend Verified Rollback & `skipPaste` Fallback to Legacy Quill**: Include `.ql-editor` and `rich-textarea` in `AutoConnectors`'s post-failure draft rollback verification loop (matching `BetterQueue` and `CustomInstructions`) so an unaccepted send never drops the user's original draft on Legacy Angular UI.

## 0.2.299

- **Complete Legacy Angular `.ql-editor` & `input-area-v2` Guards (`BetterQueue`, `SubagentPill`, `Gemini Core`)**:
  - **Exclude Legacy Quill Editors From Attachment Preview Recovery & Enter Target Scope (`BetterQueue`)**: Exclude `.ql-editor` and `rich-textarea` in `recoverComposerPreviewFiles()` so inline chip `<img>` icons are never recovered as queued file attachments, and include `input-container` / `input-area-v2` in attachment-only Enter target matching.
  - **Skip Legacy Quill Mutations & Align Clear-Draft Scope (`SubagentPill`, `Gemini Core`)**: Add `.ql-editor`, `rich-textarea`, and `input-area-v2` to `SubagentPill`'s `IGNORED_MUTATION_ANCESTOR_SEL` and `Gemini Core`'s empty-editor dock lookup.

## 0.2.298

- **Complete Legacy Angular Composer Scope & Attachment Cleanup Parity (`Gemini Core`)**:
  - **Protect Legacy `.ql-editor` & `input-area-v2` Across Attachment & Post-Send Helpers**: Exclude `.ql-editor` / `rich-textarea` inside `clearComposerStagedAttachments()` so Legacy inline chip `<img>` icons are never mistaken for removable attachment tiles, and include `input-container` / `input-area-v2` in `composerHasPendingAttachmentUpload()`, `clearComposerStagedAttachments()`, `collapseIslandComposerPill()`, `syncEmptyComposerPostSend()`, and Enter-to-send attachment target checks.

## 0.2.297

- **Prevent Legacy Quill Inline Chip Icons From Triggering False Attachment Detection (`Gemini Core`)**:
  - **Exclude `.ql-editor` / `rich-textarea` in `composerHasStagedAttachments()`**: Exclude `.ql-editor` and `rich-textarea` (matching `[data-lexical-editor='true']`) when scanning for staged attachment images inside the composer, and include `input-area-v2` in scope resolution so inline connector chip `<img>` icons on Legacy Angular UI are never misclassified as staged file attachments by `AutoRetry`, `InputHistory`, `PreferTask`, or `ChatStateFavicons`.

## 0.2.296

- **Fix Dual-Highlight Row in Legacy Angular `@` Mention Menu (`BetterMentions`)**:
  - **Suppress Native `.at-mentions-v2-item--active` When GG++ Active Row Differs**: Legacy Angular's redesigned `@` mention menu highlights its default row with `.at-mentions-v2-item--active` rather than `[data-highlighted]`. Extended `BetterMentions`'s dual-highlight suppression CSS and overlay watcher selectors to cover `.at-mentions-v2-item--active`, `.at-mentions-v2-panel`, and `.at-mentions-menu-redesign-panel` so pinned items and keyboard navigation never leave two rows highlighted at once.

## 0.2.295

- **Complete Legacy Angular `<thinking-dots-animation>` & `<spark-thinking-steps>` Tag Parity (`Gemini Core`, `BetterNavigator`, `RecentTopics`)**:
  - **Subagent Spinner Detection on Legacy `<thinking-dots-animation>` (`Gemini Core`)**: Recognize custom element tag `<thinking-dots-animation>` in `isProgressElement()`, `SUBAGENT_SPINNER_SEL`, and settled-turn filtering inside `generationState.ts` so `hasRunningSubagents()` detects active Legacy Angular subagent indicators reliably.
  - **Navigator Thinking-Step Connectors & Clean Topic Previews (`BetterNavigator`, `RecentTopics`)**: Add `<spark-thinking-steps>` to `BetterNavigator`'s thinking-ticker matcher (`navItems.ts`) and add `spark-thinking-steps, thinking-dots-animation` to `RecentTopics`'s `MODEL_BODY_THOUGHT_NOISE_SEL` so Legacy thinking headers never leak into conversation preview cards.

## 0.2.294

- **Eliminate Frame-0 Menu Flash on Legacy Angular CDK Overlays (`ResponseMenuCleaner`, `SettingsMenuCleaner`)**:
  - **Cover `.cdk-overlay-pane` & Actual Legacy Overflow `data-test-id`s**: Extend the Frame-0 pre-paint cloak CSS in `ResponseMenuCleaner` and `SettingsMenuCleaner` to match `.cdk-overlay-pane` alongside `.cdk-overlay-popover`, and include Legacy Angular's `tts-button`, `export-docs-button`, `export-gmail-button`, and `report-legal-issue-button` `<gem-menu-item>` identifiers so uncleaned response and settings menus never flash for a frame before rAF cleanup completes.

## 0.2.293

- **Hide Empty Response `More` (`...`) Button Proactively on Legacy Angular UI (`ResponseMenuCleaner`)**:
  - **Proactive Legacy Empty-Trigger Hiding & Wrapper Collapse**: Legacy Angular `message-actions` lazy-renders `<mat-menu>`, so `readIslandMoreMenuFiberItems()` returned `null` and left the `...` overflow trigger visible even when all 4 standard Legacy overflow items (`Listen`, `Export to Docs`, `Draft in Gmail`, `Report legal issue`) were hidden and no Like/Star/GG++ items were moved into the menu. Added `isLegacyMoreMenuGuaranteedEmpty()` proactive detection, session-wide empty-signature propagation across sibling `message-actions` bars, and CSS rules collapsing `message-actions gem-icon-button` and `.more-menu-button-container` wrappers cleanly with no layout gap; also increased the Neon Island React fiber walk depth from 24 to 40.

## 0.2.292

- **Complete Legacy Angular `.at-mentions-v2-panel` / `.at-mentions-menu-redesign-panel` Recognition Across 12 Plugins**:
  - **Recognize Class-Based Legacy `@` Mention Overlays (`InputHistory`, `EditMentions`, `Gemini Core`, `Menus`, `AutoConnectConnector`, `BetterModeSelect`, `ConnectorIcons`, `NoShareLink`, `ResponseTimer`, `ResponseMenuCleaner`, `SettingsMenuCleaner`, `BetterSidebar`, `Cleaner`)**: Legacy Angular UI renders the redesigned `@` mention popup as `<div class="cdk-overlay-pane at-mentions-menu-redesign-panel"><infinite-scroller class="at-mentions-v2-panel" role="menu">` with `.at-mentions-v2-item` rows (without `#at-mentions-v2-panel` / `id^="at-mentions-v2-item-"` IDs). Added `.at-mentions-v2-panel`, `.at-mentions-menu-redesign-panel`, and `.at-mentions-v2-item` parity everywhere `#at-mentions-v2-panel` was checked so `InputHistory` stops hijacking ArrowUp/ArrowDown while the `@` mention menu is open, `EditMentions` detects visible native mention panels instead of overlapping them, `Gemini Core` suppresses post-send blur and silent-composer flashes cleanly, `Menus` never treats the mention menu as a regular `role="menu"`, `AutoConnectConnector` marks truncated popups properly, and `ConnectorIcons` also excludes `.ql-editor` / `input-area-v2` / `rich-textarea` in its MutationObserver skip filter.

## 0.2.291

- **Extend Legacy Angular `.inline-chip` Support to Sent Prompts, Navigator Outline & Edit-Mention Catalog (`Gemini Core`, `BetterNavigator`, `EditMentions`)**:
  - **Clean Sent-Prompt Extraction & Outline Chip Detection**: Include `.inline-chip` and `[data-chip-raw-text]` (with `.inline-chip-label` / `data-doc-chip-title`) in `extractCleanUserNodeText()`, `elementHasUserPromptContent()`, `BetterNavigator`'s `NAV_CHIP_SELECTOR` / chip counter, and `EditMentions`'s DOM catalog harvesting.

## 0.2.290

- **Complete Legacy Angular `.inline-chip` Mention Recognition Across Composer & Connector Plugins (`Gemini Core`, `AutoConnectors`, `AutoConnectConnector`, `BetterQueue`, `CustomInstructions`, `CompactRightSidebar`)**:
  - **Recognize Legacy Quill `.inline-chip` (`[data-chip-raw-text]` / `[data-doc-chip-title]`) Everywhere**: Add `.inline-chip`, `[data-chip-raw-text]`, and `[data-doc-chip-title]` to `EDITOR_MENTION_CHIP_SEL`, `isEditorMentionChip()`, `AutoConnectors`'s `EDITOR_CHIP_SEL`, `AutoConnectConnector`'s `extractConnectorChipLabel()` (reading `.inline-chip-label`, `data-doc-chip-title`, and `data-chip-raw-text`), `BetterQueue`'s `composerHasTextOrChips()`, and `CustomInstructions`'s `hasEditorText()`, preventing duplicate connector injection or misclassifying chip-only Legacy Quill prompts as empty.
  - **Protect Legacy `<spark-thinking-steps>` in `CompactRightSidebar`**: Include `spark-thinking-steps` in `EXCLUDED_CONTROL_SEL`.

## 0.2.289

- **Recover `aria-label` Fallback on Legacy Angular `aria-hidden` Thinking & Subagent Labels (`ResponseTimer`, `SubagentPill`)**:
  - **Preserve Thinking & Subagent Status Text on Legacy `<spark-thinking-steps>` (`ResponseTimer`, `SubagentPill`)**: When stripping decorative icon ligatures (`[aria-hidden='true']`) empties a Legacy Angular `.thinking-header` element whose visible label `<span>` is marked `aria-hidden="true"`, fall back to the parent control's `aria-label` so thinking anchor matching and subagent status extraction never miss Legacy Angular headers.

## 0.2.288

- **Fix Model Timestamp Horizontal Offset on Legacy Angular `<spark-thinking-steps>` & Indented Lists (`MessageTimestamps`)**:
  - **Stop Skipping Visible `aria-hidden="true"` Thinking Header Labels (`MessageTimestamps`)**: Legacy Angular `<spark-thinking-steps>` renders its visible `"Finished thinking"` label inside `<span aria-hidden="true" class="gds-body-l">` because the parent `.thinking-header` holds `aria-label`; `isIgnoredTextParent()` previously skipped that span and anchored the timestamp to an indented list or block in the reply body below (~24px to the right). Non-icon text inside `.thinking-header` / thinking-header toggles is now kept as the anchor, and indented `ul`/`ol`/`blockquote` first blocks snap back to their container's left edge.

## 0.2.287

- **Legacy Angular `.ql-editor` Parity for `CustomInstructions` & `PreferTask`**:
  - **Preserve Inline Connector Chips & Verify Rollback on Legacy Quill (`CustomInstructions`)**: When prepending a custom instruction preset in Legacy Angular `.ql-editor` containing existing connector mention chips, route through `bindLexicalConnectors()` instead of flattening chips to plain text, and verify/fallback draft restoration on `.ql-editor` if a send is not accepted.
  - **Re-Evaluate Task Toggle After Draft Clear in Legacy Quill (`PreferTask`)**: Observe `.ql-editor` alongside `[data-lexical-editor='true']` in `PreferTask`'s scoped mutation observer so clearing an outgoing draft or silent `@` probe in Legacy Angular UI re-triggers Task selection cleanly.

## 0.2.286

- **Fix Queued Message Send Reliability & Eliminate Mode-Menu Stall on Legacy Angular UI (`BetterQueue`, `BetterModeSelect`)**:
  - **Legacy `.ql-editor` Settle, One-Shot Enter Fallback & Draft Restore Parity (`BetterQueue`)**: Extend `BetterQueue`'s post-fill settle (`60ms`), one-shot `Enter` submit fallback after `gemini.send()` if Angular has not yet flushed editor state, post-send draft restoration verification, and tray-position observer editor exclusion from `[data-lexical-editor='true']` to also cover Legacy Angular `.ql-editor`.
  - **Skip Redundant Thinking-Submenu Round-Trips on Legacy Mode Pickers (`BetterModeSelect`)**: Remember when the native Angular mode picker (`[data-test-id^='bard-mode-option-']` / `gem-menu-item`) has no thinking-level submenu so `pickModelAndThinking()` short-circuits in `0ms` when the target model is already selected instead of opening/closing the CDK overlay and stealing focus before `BetterQueue` dispatches.

## 0.2.285

- **Full Legacy Angular `<spark-thinking-steps>` & `<thinking-dots-animation>` Tag Parity (`Gemini Core`, `ThinkingPanel`, `ResponseTimer`, `MessageTimestamps`, `ResponseModel`, `SubagentPill`, `ExportChat`)**:
  - **Recognize Legacy Angular `<spark-thinking-steps>` & `<thinking-dots-animation>` Custom Elements (`Gemini Core`)**: Add `spark-thinking-steps` and `thinking-dots-animation` element selectors alongside Neon Island's `[data-testid='spark-thinking-steps']` / `[data-testid='thinking-dots-animation']` across `SEL.thoughts`, `computeActiveTurnSignature()`, `hasActiveThinkingOrToolCall()`, and `NON_BODY_EXCLUDED_SEL`, so active thinking detection, progress tracking, and clean reply text extraction work consistently on Legacy Angular UI.
  - **Scrollable & Height-Capped Legacy Spark Thinking Panels (`ThinkingPanel`)**: Extend `THINKING_HOST_SEL`, `THINKING_SCOPED_HOST_SEL`, `buildThinkingPanelCss()`, and `unclipThinkingContainers()` to cover Legacy Angular `<spark-thinking-steps>` (`div.thinking-collapsible` and `.v2-scroll`) without breaking collapsed states or causing double scrollbars.
  - **Aligned Timers, Timestamps, Model Badges, Subagent Filtering & Exports (`ResponseTimer`, `MessageTimestamps`, `ResponseModel`, `SubagentPill`, `ExportChat`)**: Include `spark-thinking-steps` and `.thinking-header` (`[role='button'][aria-expanded]`) in timer chrome/mutation checks, timestamp alignment and expand-state keys, clean reply copy chrome stripping, subagent thinking-body filtering, and Markdown chat export noise stripping.

## 0.2.284

- **Restore Default Three-Dot Thinking Indicator on Legacy Angular UI (`DefaultThinkingIndicator`)**:
  - **Morph Legacy Angular `<thinking-dots-animation><span class="snowflake-thinking-indicator">` Snowflakes into Default Dots (`DefaultThinkingIndicator`)**: Extend `DEFAULT_THINKING_INDICATOR_CSS` to cover Legacy Angular UI's class-based seasonal snowflake markup (`.snowflake-thinking-indicator`, `.snowflake-stage`, `.snowflake-glyph-wrapper`, and `svg.snowflake-glyph`) alongside Neon Island's `data-thinking-variant="snowflake"` attributes—hiding the snowflake SVGs, suppressing 3D glyph tumble, and rendering crisp `currentColor` circular dots in the native 3-slot orbit.

## 0.2.283

- **Complete Legacy Angular UI Inline Chip, Sidebar Bulk-Delete & Task-Thinking Parity (`Gemini Core`, `BetterSidebar`, `TaskThinking`)**:
  - **Legacy `.inline-chip` Mention Extraction (`Gemini Core`)**: Read `.inline-chip-label`, `data-doc-chip-title`, and `data-chip-raw-text` inside `extractEditorMentionChipText()` so Legacy Angular Quill inline chips (`<span class="inline-chip" data-chip-raw-text="@...">`) serialize cleanly with `@` prefixes and zero stray `\ufeff` characters across `InputHistory`, `AutoConnectors`, and `BetterQueue`.
  - **Legacy Sidebar Row Menu & Composer Watcher Parity (`BetterSidebar`, `TaskThinking`)**: Include `[data-test-id='actions-menu-button']` in `BetterSidebar`'s bulk-delete fallback selector and observe `input-container` / `input-area-v2` alongside `[data-chat-composer-dock]` in `TaskThinking`'s DOM watcher.

## 0.2.282

- **Restore Dual Legacy Angular UI (`.ql-editor` / `input-container`) & Neon Island UI Parity (`Gemini Core`, `AutoConnectors`, `AutoConnectConnector`, `CustomInstructions`, `BetterQueue`)**:
  - **Legacy Angular Composer Button & Quill Mention Parity (`Gemini Core`)**: Extend `SEL.sendButton`, `SEL.stop`, and `SEL.mic` fallbacks from `[data-chat-composer-dock]` to also cover Legacy Angular `input-container` and `input-area-v2` (including direct `button.send-button` controls), expand `EDITOR_MENTION_CHIP_SEL` to recognize Legacy Quill mention blots (`.ql-mention`, `span.mention[data-denotation-char="@"]`, `.extension-mention`), and pass `useSelectAllCmd = true` on full replacements in the Quill path of `setEditorElementText()`.
  - **Unblock Legacy `@` Mention Popups During Silent Rewrites & Probes (`AutoConnectConnector`, `AutoConnectors`)**: Add `.at-mentions-menu-redesign-panel`, `.at-mentions-v2-panel`, `.cdk-overlay-pane .mat-mdc-menu-panel`, and `.cdk-overlay-pane .mat-mdc-autocomplete-panel` to `MENTION_HOST_OR_POPUP_SEL` so `isOverlayElementVisible()` no longer rejects Legacy Angular `@` mention overlays hidden with `opacity: 0` during `beginSilentComposer()`, and accept Legacy Quill mention insertion (`!isAnyMentionPopupVisible && hasConnectorMention(...)`) in `bindLexicalConnectors()` so bound mentions are not misclassified as failed and wiped.
  - **Equal Send-Acceptance Window & Enter Fallback on Legacy Quill (`AutoConnectors`, `CustomInstructions`, `BetterQueue`)**: Extend Legacy UI send-acceptance polling from `650ms` to `1100ms` and enable the synthetic `Enter` fallback for `.ql-editor` across `AutoConnectors`, `CustomInstructions`, and `BetterQueue`.

## 0.2.281

- **Fix Native Reply Quote Banners Getting Stuck in the Composer After Send (`QuoteHelper`, `Gemini Core`, `AutoConnectors`, `CustomInstructions`, `BetterQueue`, `AutoConnectConnector`, `EditMentions`)**:
  - **Atomic React Fiber Quote Clearing & Multi-Quote List DOM Fallback (`QuoteHelper`)**: Upgrade `clearComposerNativeQuote()` to walk Neon Island's React Fiber tree (with Gecko Xray `wrappedJSObject` support) and invoke `onDismissReplyQuote()` / `clearQuotes()` directly alongside `onDismissReplyQuotesCapAlert()` / `dismissCapAlert()` and `dismissSnack("composer-quote-removed-snackbar")`—clearing single and multi-quote lists atomically without spawning the 5-second undo snackbar or triggering `e.detail === 0` focus steals; when React Fiber is unavailable, fall back to clicking all matching dismiss buttons in reverse order so multi-quote lists clear completely, and update `readComposerNativeQuote()` and `findComposerNativeQuoteEl()` to handle `[data-testid="composer-quote-banner-list"]` cleanly while ignoring `[data-testid="composer-quote-cap-alert"]`.
  - **Resilient Post-Send Quote Recovery, `snapshotToken` Preservation & Quote-Only `Enter` Handling (`Gemini Core`)**: Capture structured pre-send quote payloads (`readComposerNativeQuotePayloads`) with a `quotesClearedOnce` latch and `areComposerQuotesSubsetOf()` verification in `scheduleBlurWhenComposerClears()`, protect Neon Island's deferred `getSendSnapshotToken()` against premature Lexical text wipes at `540ms–1650ms` while a quote banner is still pending reset, recover verified residual quote banners after `540ms` once the send is accepted even if the user clicked elsewhere on the page (`postSendUserReengaged`, without stealing focus), follow up with `syncEmptyComposerPostSend()` / `collapseIslandComposerPill()` after React commits quote removal, and include `composerHasQuoteBanner()` in capture-phase `Enter` send detection so quote-only sends are tracked end-to-end.
  - **Subset-Based Residual Quote Sweeps & Silent `@` Probe Guards (`AutoConnectors`, `CustomInstructions`, `BetterQueue`, `AutoConnectConnector`, `EditMentions`)**: Replace brittle single-string equality checks in `AutoConnectors`, `CustomInstructions`, and `BetterQueue` with `areComposerQuotesSubsetOf()` + `quotesClearedOnce` latches and extended post-send sweeps (safely clearing partial multi-quote residues while never removing a newly staged quote), and guard silent `@` connector/mention composer probes with `composerHasQuoteBanner()` so staged quotes are never disturbed.

## 0.2.280

- **Multi-Tab Completion Toast & Audio Routing Across Open Gemini Tabs (`CompleteToast`, `ResponseNotification`)**:
  - **Foreground Visible Gemini Tab Notification Delivery & Hidden Duplicate Suppression (`CompleteToast`, `multiTabBus`)**: Route background-tab reply completion toasts (`toast:show` over `BroadcastChannel("ggpp:multi-tab-notify:v1")` with JSON-string Gecko Xray safety and `localStorage` `storage` event fallback) directly onto whichever Gemini tab is currently visible in the browser (`!document.hidden`), prioritizing the focused window (`document.hasFocus()`) with a `40ms` yield fallback for unfocused split/secondary monitors, and automatically removing the unseen duplicate toast on the hidden source tab upon `toast:ack-visible`.
  - **Cross-Tab Dismiss Sync & All-Hidden Tab Catch-Up (`CompleteToast`)**: Synchronize single-card `×` dismiss, click-to-jump navigation, `Dismiss all`, new reply starts, and direct tab-bar switches back to the finished conversation (`visibilitychange` -> `viewed-conv`) across all open Gemini tabs without clearing remote toasts on tab teardown; and persist short-TTL unread completion records (`ggpp:ct:pending:v1`, 10-minute TTL) when all Gemini tabs are in the background so whichever Gemini tab the user returns to first surfaces the completion toast immediately.
  - **Cross-Tab Audio Chime Delegation & Deduplication (`ResponseNotification`)**: Deduplicate completion notifications across open Gemini tabs (`notif:complete`) and delegate built-in/custom sound chime playback to the active visible user-gestured Gemini tab whenever the background source tab's `AudioContext` is ungestured or suspended—ensuring reliable single-chime playback without double chimes.

## 0.2.279

- **Stop `ResponseTimer` Thinking Timer Immediately Upon Official Thinking Duration Display & Start Subsequent Post-Thinking Timing When Needed (`ResponseTimer`)**:
  - **Sub-Frame Official Thinking Duration Detection & Immediate Thinking-Row Timer Stop (`ResponseTimer`)**: Detect Gemini's native thinking duration labels (`Thought for 1820s`, `Thought for 1m 20s`, and localized equivalents across major locales) via a DOM-safe label extractor that strips GG++'s own `.ggpp-response-timer` / `[data-ggpp-own]` badges and Material icon ligatures before matching, paired with a scoped `characterData` + `childList` `MutationObserver` on the active thinking header so the GG++ thinking timer stops and clears from the thinking row on the exact frame official thinking duration appears—eliminating side-by-side time discrepancies (such as `Thought for 1820s` alongside a ticking `30m 56s` pill).
  - **Conditional Subsequent Post-Thinking Timer & Anti-Pullback Floor (`ResponseTimer`)**: When generation or streaming continues after official thinking duration appears (either streaming post-thinking response body/tools within the same `<model-response>` or transitioning across a steered turn via `[data-testid="optimistic-steering-thinking"]` into a new `<model-response>`), immediately start a fresh `0.0s` subsequent timer anchored below the thinking card and above the response body (or on the new steered thinking anchor), guarded by `postThinkingFloorMs` and isolated `post:` persistence keys so parent-turn `timestampMs` or `relayWallDurationMs` never pull the subsequent timer back to the original thinking start, while spawning zero extra badges when the turn has already finished.
- **Self-Heal Vanished Post-Send Turns on Page Refresh & Guard Pre-Send Silent-Mask Rewrites Against Unload Loss (`Gemini Core`, `AutoConnectors`, `CustomInstructions`)**:
  - **Automatic Post-Send Reload Missing-Turn Reconciliation (`reloadTurnHealer`, `Gemini Core`)**: Address Neon Island's `Turn N >= 2` Oxygen-to-Footprints/BAS persistence lag on page refresh (where `SavedConversationSurface` retries unpersisted Turn 1 via `canRetryUnpersistedTurn1` but freezes on stale `SavedConversationPageQuery` SSR snapshots for Turn `2+` until a subsequent message triggers `useChatSessionRefreshTurnsQuery`). Record short-TTL per-tab `sessionStorage` send breadcrumbs anchored to `prevTopRequestId` and core/expanded prompt text across native, `Steer`, `AutoConnectors`, `CustomInstructions`, and `BetterQueue` sends (including `/app` -> `/app/<id>` promotion), inspect `usePersistedChatSession_conversationTurns` on reload, and drive bounded non-overlapping React Fiber `refreshTurns` retries (`450ms..9000ms`, preferring `Rt.refreshTurns` callback handles) so freshly sent Oxygen/steered turns appear automatically after refresh without requiring another message send.
  - **Pre-Send Silent-Mask `beforeunload` Guard & Interrupted Draft Recovery (`AutoConnectors`, `CustomInstructions`, `Gemini Core`)**: Attach a scoped `beforeunload` guard and temporary `sessionStorage` draft checkpoint strictly during the asynchronous `beginSilentComposer("send")` chip-binding window (`inFlight && !dispatchTriggered`), clearing both atomically the instant `gemini.send()` dispatches and restoring any unsent draft automatically if a page reload interrupts pre-send connector/preset injection.

## 0.2.278

- **Fix Hours-Early Send/Reply Timestamps, Multi-Hour `ResponseTimer` Jumps on New Turns & Permanent `user-query` Send-Timestamp Lock (`MessageTimestamps`, `ResponseTimer`, `Gemini Core`, `IslandTurnSource`)**:
  - **Prevent Pre-Mount `gemini:response-start` & `checkGenerating` from Reading the Previous Turn's Settled `<model-response>` (`MessageTimestamps`, `Gemini Core`, `ResponseTimer`)**: Guard `gemini:response-start`, `gemini:reply-turn-start`, `Gemini Core` `tailRespForStart`, and `ResponseTimer` `pickLiveTargetResponse` / `startTimer` against treating an earlier turn's `<model-response>` (located before the latest `<user-query>` or already terminal/settled) as the active turn when generation begins one frame before the new `<model-response>` mounts—eliminating the root cause where `activeReplyStart` and `ResponseTimer` copied a 2+ hour-old previous turn timestamp (immediately jumping the live timer to several hours and dragging both send and reply timestamps backward).
  - **Eliminate the Neon Island `user-query` Self-Healing Deadlock & Repair Previously Poisoned Send Timestamps (`MessageTimestamps`)**: Because Neon Island renders `<section data-test-id="user-query">` outside `<Qa.Provider value={Xo}>` (`xo === null`, `isTerminal === false`), inherit the paired first `<model-response>`'s authoritative `timestampMs` when `user-query` lacks its own, heal poisoned `pendingStamps` and persisted `stamps` (including in-place fallback hash slots) unconditionally whenever `Math.abs(startVal - fiberTs) > 90_000` without requiring `isTerminal === true`, and stop `resolveUserStoredTimestamp` from dragging a chronologically newer user send timestamp backward onto a stale `prevTimestamp`-copied reply timestamp.
  - **Enforce Preceding-Turn Chronological Monotonicity & Fresh-Send Floors Across Live Timers & Fiber Lookups (`ResponseTimer`, `Gemini Core`, `IslandTurnSource`)**: Enforce a strict preceding-`<model-response>` timestamp floor (`readPrecedingModelFloorMs`) and fresh `convSendAt` lower bound across `ResponseTimer` `startTimer()`, `tick()`, `ggpp:response-start-sync`, virtualized `infinite-scroller` unmount transfers (`!active.targetEl.isConnected`), `gemini:reply-turn-start` `sameForkedTurn` checks, and `Gemini Core` `endTimer` debounce / `tailAuthStart` paths, while verifying `domRequestId` / `domTurnId` identity before adopting `memoCache` Fiber records in `readIslandElementTurnSnapshot`.

## 0.2.277

- **Fix Image-Attached Message Queueing & Eliminate 300ms `.ggpp-q` Queue Tray Disappearance (`BetterQueue`, `AutoConnectors`, `CustomInstructions`, `Gemini Core`)**:
  - **Prevent Same-Tab `data:changed` Self-Echo from Wiping Queued Attachment Items (`BetterQueue`)**: Guard `BetterQueue`'s `ctx.on("data:changed")` handler with a `selfSaveDepth` counter around `save()`'s `ctx.data.set("queues", ...)` and `ctx.data.set("queueLoops", ...)` writes (which intentionally omit binary attachments from `GM_setValue` via `stripUnpersistable`), and merge live local `itemFiles`-backed items on external cross-tab `data:changed` broadcasts so `.ggpp-q` never vanishes 300ms after pressing `Enter` on an image-bearing message.
  - **IndexedDB Binary Attachment Persistence Across Reloads & Inline Queue Thumbnails (`BetterQueue`)**: Persist queued image/file binaries (`ArrayBuffer` records capped at 25 MiB per item with 24-hour TTL pruning) in IndexedDB (`ggpp_better_queue_files_v1`) when `persistAcrossRefresh` is enabled, hydrating queued attachments seamlessly across full page reloads and `new -> conversationId` route adoption while rendering inline `16x16` `.ggpp-q-att-thumb` image previews with automatic `URL.revokeObjectURL` cleanup.
  - **Yield `window` Capture `Enter` & Pointer Interception to `BetterQueue` (`AutoConnectors`, `CustomInstructions`, `Gemini Core`, `BetterQueue`)**: Expose `BetterQueueApi.shouldInterceptSubmit({ altKey })` and consult it inside `AutoConnectors`, `CustomInstructions`, and `Gemini Core`'s deferred image-only / mid-upload `Enter` bridge so active generation, subagent-synthesis holds, and `Alt+Enter` / `Alt+Shift+Enter` queue shortcuts route cleanly into `BetterQueue` even when Neon Island keeps `[data-testid="send-button"]` or `Steer` enabled with a staged image.
  - **Reliable Async Attachment Capture, Selective Clearing & Page-Realm Re-Attachment (`BetterQueue`)**: Wait for in-flight composer `uploadsPending` indicators before snapshotting or dispatching queued attachments, await native tile removal (`until(() => !composerHasAttachments(), 360)`) before falling back to full composer resets, track per-tile removals accurately by filename and tile index, construct `DataTransfer` / `ClipboardEvent` / `DragEvent` instances in the page realm (`resolveNetHookWindow()`) for Gecko/Violentmonkey Xray compatibility, apply `AutoConnectors` on attachment-only queued items, and preserve `.ggpp-q` geometry across `beginSilentComposer` masks.

## 0.2.276

- **Fix `BetterNavigator` Connector Icon Jitter, Mid-Generation `ResponseTimer` Elapsed Time Resets, `ChatStateFavicons` Reply Status Desync & Swap `BetterQueue` / `SubagentPill` Stacking Order (`BetterNavigator`, `ConnectorIcons`, `ResponseTimer`, `Gemini Core`, `ChatStateFavicons`, `SubagentPill`, `BetterQueue`)**:
  - **Zero-Jitter Keyed DOM Reconciliation & `MutationObserver` Loop Isolation (`BetterNavigator`, `ConnectorIcons`, `ResponseTimer`)**: Replace full `ticks.replaceChildren(...)` / `list.replaceChildren(...)` teardowns in `BetterNavigator.render()` with keyed in-place row, label, and `.ggpp-nav-ci` icon-pool reconciliation so hovered rows, `:focus-within` states, and mounted `<img>`/`<svg>` icons are never destroyed or recreated during streaming updates; pin discovered connector icons smoothly at the front of active `spark-thinking-steps-window` thinking rows so rolling two-line thought tickers never make icons pop in and out; add `decoding="sync"` and explicit `width`/`height` attributes to URL `<img>` icons in `renderResolvedConnectorIcon` and stabilize `.ggpp-nav-ci` geometry (`vertical-align: middle; contain: layout paint`, removing `:last-child` margin toggling and guarding `place()` style writes); stamp `data-ggpp-own="1"` on `.ggpp-response-timer` badges so 100ms/1000ms timer ticks no longer trigger `Gemini Core` `MutationObserver` cycles, and add `.ggpp-nav-rail, [data-ggpp-own]` to `ConnectorIcons` `MO_SKIP_ANCESTOR_SEL`.
  - **Preserve True Turn Start Elapsed Time Across Mid-Generation `Enter`, Queueing, `@Mention` Picks & `Steer` Actions (`ResponseTimer`, `Gemini Core`)**: Prevent `markSendStart()` in `ResponseTimer` and `onSend()` in `Gemini Core` from firing on composer `Enter` presses or button clicks while `isGenerating()` is true, while an `@` mention menu is open, or on `Steer`/disabled buttons (preventing queued follow-ups or `@mention` selections mid-turn—such as at `15:06` during a `14:25` turn—from wiping `runningByConv`/`startedAtByConv` and resetting the live timer to `12m 6s` instead of `53m`); allow `tick()`, `startTimer()`, `ggpp:response-start-sync`, and `Gemini Core` `tailAuthStart` to lock unconditionally to the current post-user turn's authoritative `timestampMs` (`!isStaleBeforeLatestUser`); and exclude already-settled terminal tail responses from `pickLiveTargetResponse` so historical chats never mount a transient `"running"` timer pill during SPA route switches.
  - **Synchronize `ChatStateFavicons` Reply Status with `ChatListStatus`, Live Sidebar Spinners & Gecko Post-`pageshow` Icon Batching (`ChatStateFavicons`)**: Query `chatListStatus.getResolvedStatus(conversation)` alongside active DOM streaming/subagent/sidebar `progress_activity` and `aria-describedby` running indicators, subscribe to `chatListStatus:changed`, extend active synthesis hold ceilings to 30 minutes while externally live, and transition cleanly to `"done"` when cold-loaded or subagent-paused workflows finish; set `href` on `#ggpp-favicon` prior to `<head>` insertion, re-assert `#ggpp-favicon` after `pageshow`/`load` (`+650ms` / `+1600ms`) so Firefox/Zen Browser `FaviconLoader` `ICON_LOAD_DELAY` batching never falls back to the native `512x512` `gstatic` icon, watch `type`/`sizes`/`media` head mutations, and avoid caching transient fallback `1x1` PNGs or duplicate non-animated rotation frames.
  - **Place `SubagentPill` Above `BetterQueue` & Purge Stale Historical Subagent Counts (`SubagentPill`, `BetterQueue`, `Gemini Core`)**: Hoist `SubagentPill`'s `resolvePillMount` anchor to the direct child of `[data-chat-composer-dock]` in Neon Island UI and step above any adjacent `.ggpp-q-slot`, while keeping `BetterQueue`'s `.ggpp-q-slot` unconditionally anchored immediately above the composer wrapper and ignoring `.ggpp-subagent-pill-wrap` mutations in `composerMo` for a deterministic, loop-free `[SubagentPill, BetterQueue, Composer]` vertical stack; and skip cold-loaded historical settled turns (`isHistoricalColdLoad`, `dispatchedSubagentRunningCount === 0`, or >45m old) in `findActiveSubagentStatus` and `hasRunningSubagents` so persisted `"N subagents running"` thinking-step logs never surface phantom subagent pills, stuck running timers, or rotating favicons on finished chats.

## 0.2.275

- **Fix Completion Chime/Toast Premature Triggering, Image-Attached `Enter` Submission Drops, Fabricated `ResponseTimer` Durations & Replace Connector Text with Icons in `BetterNavigator` (`Gemini Core`, `ResponseNotification`, `CompleteToast`, `ChatListStatus`, `SubagentPill`, `AutoConnectors`, `CustomInstructions`, `BetterQueue`, `ResponseTimer`, `MessageTimestamps`, `BetterNavigator`, `ConnectorIcons`)**:
  - **Accurate Full-Turn Completion Judgment Across Long Subagent & Client-MCP Workflows (`Gemini Core`, `ResponseNotification`, `CompleteToast`, `ChatListStatus`, `SubagentPill`, `BetterQueue`)**: Introduce `responseIsTrulyFinalized` so intermediate thinking-only / subagent-dispatch legs (`data-turn-status="settled"` with zero action bar and zero substantive body) never trigger early completion chimes or toasts; treat `ClientSavedGenerateResponse.finalResponse === false` and `suppressCompleteForSubagents === true` as active handoffs and inspect all thinking step cards via `querySelectorAll`; detect Neon Island `aria-describedby` running status spans and collapsed-drawer `progress_activity` ligatures in `rowShowsNativeSpinner`; extend active subagent synthesis hold windows to 30 minutes while Relay or live generation remains active and compute `workflowComplete` before clearing subagent state in `finish()`; coordinate `ResponseNotification` and `CompleteToast` with `BetterQueue.hasPendingAutoSend`, evaluate `onlyWhenHidden` before recording `notified` keys, and bypass `requestAnimationFrame` in hidden tabs inside `SubagentPill`.
  - **Reliable Direct `Enter` Submission with Attached Images (`Gemini Core`, `AutoConnectors`, `CustomInstructions`, `BetterQueue`)**: Move `AutoConnectors` and `CustomInstructions` `Enter` interception to `window` capture (ahead of `Gemini Core`'s `document` capture listener) and guard `Gemini Core` against intercepted/rewriting `Enter` events; allow `text/plain` `ClipboardEvent("paste")` first when rewriting prompts with staged attachments (preserving staged image tiles while reliably updating Lexical state across popup focus changes) and allow attachment-only prompts to attach selected auto-connectors; wait up to 10 seconds for in-flight attachment uploads (`uploadsPending`), verify non-empty rewritten editor state and actual send dispatch before accepting or clearing attachments, recognize `[data-ggpp-silent-shell="1"]` send buttons during silent rewrites, and bridge native image-only or mid-upload `Enter` presses directly to `sendButton().click()` once upload completes.
  - **Eliminate Fabricated Multi-Hour `ResponseTimer` Pills & End Timestamps and Self-Heal Stale Entries (`ResponseTimer`, `MessageTimestamps`, `Gemini Core`)**: Remove `ClientConversation.timestamp` (`conversationUpdatedTimestampMs`) as a turn-completion fallback (preventing conversation-open or mark-read timestamps hours later from fabricating durations such as `2h 27m 29s` / `11:21 - 13:48`); block cold-loaded historical turns (`isHistoricalColdLoad`) and unverified background away entries from computing `Date.now() - turnStart`; broaden Relay `responseTimestampMicros` / `modelResponses` completion timestamp extraction; and overwrite previously poisoned or inflated persisted durations and `endStamps` downward when authoritative Relay wall-clock durations or single-RPC `serverE2eMs` telemetry disagree.
  - **Inline Connector Icons in `BetterNavigator` Outline Menu (`BetterNavigator`, `ConnectorIcons`)**: Register the `connectorIcons` service synchronously at `SiteReady` (with direct registry fallback when `ConnectorIcons` is disabled) and walk user and model message DOM in document order (`buildNavRowSegments`) to replace `@`-less native/enhanced connector chips, plain-text `@Connector` mentions, confirmation card connector titles, and `spark-thinking-steps` MCP step labels in `.ggpp-nav-menu` rows with compact tinted `.ggpp-nav-ci` icon badges (`@Connector` tooltips, dark-theme adaptive inversion, consecutive-duplicate icon collapse, `+N` overflow pills, single-connector label retention, Material ligature glyph stripping, and live re-render on `connectorIcons:updated`).

## 0.2.274

- **Adopt Native Gemini Cascading Layout & Styling for `BetterQueue` Model + Thinking-Level Picker (`UI`, `BetterQueue`, `BetterModeSelect`)**:
  - **1:1 Native Neon Island Cascading Menu Chrome (`ui/ui.css`, `ui/index.ts`)**: Add a `variant: "native"` menu mode (`.ggpp-menu.ggpp-menu-native`) matching Gemini's native BaseUI model picker geometry and dark/light tokens (`28px` outer card radius, `8px` container inset, concentric `20px` item pill radius, `58px` two-line rows, left `check_small`-aligned checkmark gutter in `currentColor`, inset `1px` separator via `dividerBefore`, persistent `[data-submenu-open="true"]` pill highlight on active submenu triggers, flush side cascading with viewport-edge left flip, bottom-baseline alignment when opening upward above bottom-docked controls, and capture-phase `Escape` dismissal).
  - **Two-Line Model Tiers & Side-Cascading `Thinking level` Submenu (`BetterQueue`, `BetterModeSelect`)**: Render queued-message model menus with native two-line tier descriptions + model subtitles (`Everyday help / Helium`, `Deeper analysis / Neon`, `Code & complex work / Carbon` and localized `zh-CN` / `zh-TW` equivalents), a subtle horizontal divider, and a cascading `Thinking level` (`High >`) row that opens the native side card (`Low / Fast and efficient`, `Medium / Balanced depth`, `High / Extra thorough`), dynamically harvesting live localized copy from Gemini's native picker DOM while providing full `en` / `zh-CN` / `zh-TW` fallbacks and crisp primary/muted contrast on the inline row chip (`Carbon High`).

## 0.2.273

- **Add Full Configuration Export/Import (`Backup` Tab) & Per-Message Queued Model Thinking Level (`Default: High`) (`Settings`, `BetterQueue`, `BetterModeSelect`, `TaskThinking`, `Themes`, `QuickCSS`, `CustomInstructions`, `AutoConnectors`, `BetterMentions`, `Menus`, `UI`)**:
  - **`Userscript++`-Aligned `Backup` Tab & `SettingsFlyout` Integration**: Register a built-in `Backup` tab (`order: 60`, `ArchiveIcon`) in GG++ Settings and the native `SettingsFlyout` menu with one-click JSON export (`ggpp-settings-YYYY-MM-DD.json`, `format: "userscript-pp-settings"`), `Include sensitive values` and `Include plugin data` toggles, a confirmation preview dialog (`"Import settings?"`) summarizing plugin toggles, modified settings, configuration data diffs (`Themes`, `Quick CSS`, `Favorites & pins`, presets, connectors), and skipped invalid entries, plus an `Undo` action toast and 7-day persistent `Undo last import` row backed by `UserscriptPPImportUndo`.
  - **Dual-Storage Configuration Bridge, Zero-Reload Hot-Apply & Modal/Toast Guard Hardening**: Export and restore core user configurations stored inside per-plugin `ctx.data` (`Themes`, `Quick CSS`, `Favorites & pins`, `SettingsFlyout`, `SettingsMenuCleaner`, `BetterModeSelect` pins, `BetterMentions` icons/order/pins, `AutoConnectors` assignments/catalog, and `CustomInstructions` presets/assignments) by default while preserving local runtime caches/history (`firstSeen`, learned catalogs, native icons, `AccountSwitcher` saved accounts when omitted/redacted), broadcast live `settings:<id>` / `data:changed` updates across all config plugins, mount file-picker/download controls inside the active Settings container, and allow clicking `.ggpp-toasts` (`Undo` / `Dismiss`) while Settings remains open.
  - **Per-Message Model Thinking Level in `BetterQueue` (`Default: High`)**: Add `Item.thinkingLevel` (`"low" | "medium" | "high"`, defaulting to `"high"` via `defaultThinkingLevel`) to `BetterQueue`, render the model chip on each queued row with composer-matched `Model Level` typography (e.g. `Carbon High`, maintaining subgrid column alignment and omitting the badge on `Auto`), expand the row model popup menu with a one-click `Thinking level` (`Low`, `Medium`, `High`) section alongside model choices, extend `BetterModeSelect` (`ModelsApi.pickModelAndThinking` / `currentThinkingLevel`) to switch both model and thinking level silently and restore the previous composer state after sending, and coordinate temporary `queueOverrideLevel` with `TaskThinking` in Task mode.

## 0.2.272

- **Fix Post-Reload `ResponseTimer` Reset-to-Zero, Missing Timer Pills on Settled `Finished thinking >` Turns & Remaining Cross-Plugin Overlay Collisions (`ResponseTimer`, `MessageTimestamps`, `Gemini Core`, `InputHistory`, `UsageDisplay`, `AutoConnectors`, `UI`, `CompleteToast`, `Oneko`, `BetterComposer`, `BetterNavigator`, `ChatListStatus`, `MessageStars`, `EditMentions`, `Menus`)**:
  - **Preserve Active Turn Start Time Across Mid-Generation Page Reloads & `subIndex > 0` Subagent-Wakeup Turns (`08:35` -> `20m 0s`, Never `1m 15s`)**: Flush `runningByConv` (`ggpp:rt:conv-state:v1`) to `sessionStorage` immediately on every `startTimer()` and `active.startAt` update (and on `pagehide`), persist `startedAtByConv` (`ggpp:gemini:active-starts:v1`) in `Gemini Core`, preserve `runningByConv` across empty-transcript React Suspense hydration flickers on reload, emit `ggpp:response-start-sync` whenever `activelyGenerating` turns true on a pre-stamped element (and adopt it in `ResponseTimer` whether `active` or idle), and allow `resolveAuthoritativeTurnStartMs` + `Gemini Core` `tailAuthStart` to adopt distinct Relay `timestampMs` / `requestTimestampMs` and `dataset.ggppStartMs` anchors on `subIndex > 0` post-subagent-update turns while still rejecting shared parent-turn timestamps.
  - **Restore Missing Completed Timer Pills & End Timestamps on Thinking-Only / Subagent-Handoff `Finished thinking >` Turns (`08:56` -> `08:56 - 09:02` & `6m 14s`)**: Hold `Gemini Core` `replyEndTimer` while a subagent-dispatching turn is still `isHandedOff` / `isActivelyStreaming` (`dispatchedSubagentRunningCount > 0`) and emit `gemini:reply-turn-end` reliably via `unfinalizedReplyRespEl` as soon as the turn settles or hands off to the next reply; key stored durations by `${convId}:ts:${startSec}` alongside Relay/DOM IDs and mark superseded turns authoritative so thinking-only turns without markdown bodies (`Vd` absent) survive `punctualRefresh` remounts and reloads; parse `clientStreamedDebugInfoJson` in `islandTurnSource.ts`; and recover end timestamps + completed timer pills across same-group automated continuation / subagent-wakeup boundaries (`subIndices[i + 1] === subIndices[i] + 1`).
  - **Cross-Plugin Floating Surface, Hover-Card Dismissal & Frosted-Composer Containment Hardening**: Lift `.ggpp-ih-hud` above visible `.ggpp-q` and `.ggpp-subagent-pill-wrap` banners via `computeHudAnchorTop` and hide both in open Canvas mode; dismiss high-z hover cards/tooltips (`.ggpp-ud-hover-card`, `.ggpp-ac-hover-preview`, `.ggpp-mat-tooltip`) immediately on `pointerdown`, `wheel`, `blur`, `visibilitychange`, or pointer entry onto adjacent controls/native portals; move `BetterComposer`'s `backdrop-filter: blur(...)` onto an `isolation: isolate` `::before` pseudo-element so `form` / `.input-area` never trap `position: fixed` descendants; broadcast `ggpp:modal-open` from `ui.modal()` to close higher-z sibling popups/menus; yield `.ggpp-ct-stack`, `#ggpp-oneko`, and `.ggpp-nav-rail` to open modals/lightboxes/snackbars; and broaden `@layer base` portal child z-index floors + `.uspp-notify-stack` `pointer-events: none !important`.

## 0.2.271

- **Prevent Gemini Native Tooltip & Portal Occlusion by `BetterQueue` & `InputHistory` (`UI`, `BetterQueue`, `InputHistory`)**:
  - **Native BaseUI / FloatingUI / CDK Tooltip Root-Stacking Protection (`ui/ui.css`)**: Guard `:is([data-base-ui-portal], [data-floating-ui-portal]):not([data-ggpp-cls-portal])` and `#ggpp-layer` with `!important` stacking-context resets (`position: static; z-index: auto; isolation: auto; contain: none; transform: none; filter: none; backdrop-filter: none; will-change: auto`) so custom themes, browser mods, or extensions can never trap portaled children at root painting level `0` (while keeping `<html>` as `offsetParent`), provide `@layer base` Luminous z-index fallback tokens (`--x1nvwhmy: 30000` .. `--x8dto6i: 60000`), a `30000` BaseUI/FloatingUI positioner floor, and a `1000` `.cdk-overlay-container` baseline, and pin native tooltip positioners (`:is([role="presentation"], [data-side]):has(> [role="tooltip"])`, `> [role="tooltip"]`, `[data-morph-tooltip]`) to `z-index: 50000 !important` so composer tooltips such as `"Switch model (⇧⌘M)"` always render cleanly above the queue tray.
  - **Minimal Composer-Adjacent `z-index` for `BetterQueue` (`3`) & `InputHistory` (`4`)**: Lower `.ggpp-q` from `60` to `3` and `.ggpp-ih-hud` from `65` to `4` — still strictly above Gemini's composer chrome (`.chat-container` `1`, `[data-chat-composer-dock]` `1`, `input-container` `2`) while yielding unconditionally to every native floating pill, popover, tooltip, menu, and overlay (`5..60000+`).

## 0.2.270

- **Fix Update Toast Occlusion by `BetterQueue` & Unify Root Z-Index / Toast Stacking Hierarchy Across All Overlays (`UI`, `BetterQueue`, `InputHistory`, `CompleteToast`, `Userscript++ Update UI`)**:
  - **Eliminate `#ggpp-layer` Root Stacking-Context Trap & Elevate `<uspp-ggpp-root>` (`2147483500`)**: Convert `#ggpp-layer` from `position: fixed; z-index: 2147483000` to a zero-size `position: static; z-index: auto` DOM container (preserving all 35+ `#ggpp-layer` event/observer exclusion guards while freeing its `position: fixed` children to participate directly in the document root stacking context), and raise `uspp-ggpp-root` from `2147483000` to `2147483500` so GG++ Update Toasts (`.uspp-ggpp-notify-stack`), persistent Notice bars (`.uspp-ggpp-notice`), and `"View details →"` Changelog modals (`.uspp-ggpp-overlay`) never tie with or fall behind `BetterQueue` or any `#ggpp-layer` surface regardless of DOM append order.
  - **Natural Composer-Adjacent Stacking for `BetterQueue` (`60`) & `InputHistory` (`65`)**: Place `.ggpp-q` (`z-index: 60`) and `.ggpp-ih-hud` (`z-index: 65`) cleanly above Gemini's composer chrome (`2..20`) while yielding naturally (with zero flicker) to Neon Island BaseUI/FloatingUI portals (`110+` — `+` upload menu, `@` mentions, Tools/Connectors drawer, model picker), `BetterNavigator` (`900`), Google One account bar (`988`), Angular CDK `.cdk-overlay-container` (`1000` — `#at-mentions-v2-panel`, native `mat-snack-bar-container` update/feedback toasts, `mat-dialog-container` dialogs), `CompleteToast` (`2147482500`), and all GG++ modals/menus/toasts (`2147483030..2147483300`).
  - **Monotonic High-Tier Overlay Ladder & Live Bottom-Right Toast Collision Avoidance**: Order `.ggpp-backdrop` (`2147483030`) < `.ggpp-menu` (`2147483040`) < `.ggpp-stars-list` (`2147483041`) < `.ggpp-em-popup` (`2147483042`) < `.ggpp-native-flyout` (`2147483045`) < `.ggpp-cls-native-menu` (`2147483046`) < `.ggpp-rt-overlay` (`2147483100`) < `.ggpp-toasts` (`2147483150`, never dimmed by open modal backdrops) < hover cards (`2147483200`) < `.ggpp-mat-tooltip` (`2147483300`, never hidden behind hover cards), reserve bottom clearance on `.ggpp-ct-stack` (`max-height: calc(100vh - 9.5rem)`), and publish live `--ggpp-notify-stack-offset` via `ResizeObserver` so `ui.toast` and fallback toasts stack cleanly above any active Update Toast without overlapping.

## 0.2.269

- **Align `BetterQueue` Row Action Columns Vertically & Add Per-Item / Whole-Queue Loop Mode (`BetterQueue`)**:
  - **Subgrid Vertical Column Alignment Across All Queued Rows**: Upgrade `.ggpp-q-list` and `.ggpp-q-row` to CSS Grid + `subgrid` tracks (`--ggpp-q-cols`), unify the countdown pill and clock button into a single Timer column, stretch model chips cleanly within a shared Model column, and render Row 1's `Move to top` (`⤒`) control as a dimmed disabled slot whenever 2+ messages are queued (regardless of whether Gemini is actively replying or paused), eliminating the horizontal shift between Row 1 and Rows 2+.
  - **Per-Message & Whole-Queue Loop Options (`2×`–`999×` & `∞`)**: Add a per-row **Loop** (`↻`) action button/pill (`openLoopModal` with one-click `2×`, `3×`, `4×`, `5×`, `10×`, `∞` presets, custom count input, and `Alt+Shift+Enter` composer shortcut) that repeats a prompt in place without queueing duplicate copies (preserving in-memory attachments and rearming repeating countdown intervals across iterations), plus a header **`Loop ▾`** chip that cycles the entire queue across multiple passes or infinitely while pausing safely on manual Stop or errors.

## 0.2.268

- **Recover & Preserve End Timestamps and Completed Timer Pills Across Long Multi-Step MCP Turns, Background Completions, `punctualRefresh` ID Swaps & Reloads (`ResponseTimer`, `MessageTimestamps`, `Gemini Core`)**:
  - **Main-Chat Relay `ClientConversation.timestamp` & `debugInfo` Completion Recovery (`islandTurnSource.ts`)**: Because Main Chat's `reconcileStreamedTurnRecord` leaves `responseTimestampMicros` unset (`null` outside Agent/Space DMs) while updating `ClientConversation.timestamp` (`client:assistant_lamda_ClientConversation:c_<id>`) on terminal turn completion (`c === true`) and cold reloads, extract `conversationUpdatedTimestampMs` (for the settled latest tail turn of an idle conversation) and `debugCompletionTimestampMs` (from `debugInfo.lmPrefixBlocks` `Completed At:` anchors when present) so long multi-step `@Webcodex` / `@Ego(lite) MCP` turns recover their full `start - end` range (`Dec 27 23:47 - Dec 28 00:23`) and completed timer pill (`35m 20s`) even after userscript hot-reloads or page refreshes.
  - **Bounded Post-End Settle Retries & `(convId, startAt)` `punctualRefresh` Bridge**: Replace single-shot `300ms`/`320ms` premature-completion early returns on `gemini:response-end` and `gemini:generating(false)` with a bounded `[250, 750, 1800, 4000, 8000]` retry schedule in both `MessageTimestamps` and `ResponseTimer`, and bridge `(convKey, startAt ± 5s)` via `sessionStorage`-persisted `recentConvTurnEnds` / `recentCompletedByConv` so post-stream `isAwaitingTurnPunctualRefresh` (`clientLocalTurnId` -> server `turnId` + markdown summary remount) never orphans saved end timestamps or completed badges.
  - **6-Hour Cross-Chat `GIVE_UP_MS`, `HANDED_OFF` `leave()` Guard & `gemini:response-elsewhere` End Timestamp Persistence**: Raise background `GIVE_UP_MS` from 15 minutes to 6 hours (`MAX_RUNNING_AGE_MS`), preserve `startedAtByConv` / `runningByConv` across `HANDED_OFF` chat switches and stream-abort `net:end` errors, skip backward `clampedStall` clamping on multi-step actuation turns, persist `runningByConv` & `pendingCompletedByConv` across `sessionStorage` reloads, and listen to `gemini:response-elsewhere` in `MessageTimestamps` so turns finishing in background chats always stamp their end time upon return.

## 0.2.267

- **Lock Live & Completed `ResponseTimer` to `Current Time - Start Time` & Eliminate Future End Timestamps (`ResponseTimer`, `MessageTimestamps`, `Gemini Core`)**:
  - **Per-Conversation `lastSendAtByConv` / `convSentAt` & Bidirectional `active.startAt` Lock (`22:43` + `5.6s` & `23:25` + `44m 33s`)**: Scope `lastSendAt` per conversation in `ResponseTimer` (`responseTimer/index.ts`) and `sentAt` per `lastSentConvId` in `Gemini Core` (`gemini/index.ts`) so sending a prompt in another chat never rejects an active turn's `22:43` `timestampMs` or resets its live pill to `0.0s` (`5.6s`). Bridge raw numeric `dataset.ggppStartMs` (`ggpp:response-start-sync`) from `MessageTimestamps` onto `<model-response>` and lock `active.startAt` bidirectionally in `tick()`, `startTimer()`, and `finalizeActiveTimer()` — pulling late resets back to the true turn start while pulling stale prior-turn `startAt` leaks (`22:46` -> `23:25`) forward, and clearing `startedAtByConv` when `leave()` exits an already-idle chat.
  - **Exact Completed Badge <-> Timestamp Range Sync (`22:51 - 23:37` vs `2.1s`)**: Detect client MCP / external actuation tools via `toolProcessingState.toolData.toolDisplayName` / `toolThoughtHeader`, `continuesActuationTurn`, and `spark-thinking-steps` DOM cues in `islandTurnSource.ts` when `StructuredThinkingCard_turn` omits `toolId`, store `{ durationMs, authoritative }` in `elDurations` so fallback `e2eMs` entries never masquerade as authoritative, anchor `finalizeActiveTimer()` to `now - authTurnStart`, and self-heal late-reset undercounted badges (`2.1s` -> `46m`) from `dataset.ggppDurationMs`.
  - **Prevent & Self-Heal Future End Timestamps (`23:25 - Dec 28 00:10`)**: Enforce `endT <= min(now + 5s, nextTurnStart + 5s)` and `authStart + durationMs <= min(now + 5s, nextTurnStart + 5s)` across `MessageTimestamps` (`relabel()`, `persistEndToInfo()`, `finalizeModelTurnEnd()`, `canSyncWithBadge`) and `ResponseTimer` (`finalizeActiveTimer()`, `restoreCompletedBadges()`), automatically purging any previously poisoned future `endStamps` and prior-turn-leaked `44m 33s` badges on load/render.
  - **Firefox Nightly (Gecko XrayWrapper) Compatibility & Pinned Gemini Task Duplicate Blue-Dot Fix (`ChatListStatus`, `Gemini Core`)**: Replace cross-compartment `Array.isArray(...)` checks, `waivedPageArray.map(sandboxFn)` calls, raw `Object.keys(target)` Fiber reads, and unexported Relay store callbacks across `islandTurnSource.ts`, `generationState.ts`, and `chatListStatus/index.ts` with `isArrayLikeList`, indexed `for` loops, `readOwnKeysCrossRealm`, and `exportFunction` / `cloneInto` (`toPageCallback` / `toPageData`), support button-based Gemini Task conversation rows via React Fiber `conversationId`, resolve Firefox Gecko logical `borderTopLeftRadius` / `borderStartStartRadius` when `getComputedStyle(el).borderRadius` is empty on StyleX `BadgeIndicator` dots (`x1yeh98g x14jqsep`), scope `isPinChrome` away from row/link wrappers, and hash trailing `span` chrome in `chromeSignature(row)` so pinned rows never display duplicate overlapping completion blue dots (`●●`).

## 0.2.266

- **Fix Missing Timers Across Forked Client MCP Continuations, Single-RPC Server Tool Replies, `HANDED_OFF` Stalls & Page Reloads (`ResponseTimer`, `Gemini Core`, `MessageTimestamps`)**:
  - **Seamless Forked Continuation Target Handoff (`reconcileStreamedTurnRecord` `isForkedContinuation`)**: When multi-step client MCP turns (`@Webcodex`, `@Ego(lite) MCP`) fork into a new `ChatTurnExchangeRow` (`r_step2..r_stepN`, copying the original `22:12` `turn.timestamp` while hiding and unmounting `el_1`), detect `!active.targetEl.isConnected` in `tick()`, `startTimer()`, `onResponseMount()`, and `finalizeActiveTimer()` (`responseTimer/index.ts`) as well as detached `replyElementStartedAt` entries (`gemini/index.ts`), immediately transferring the live running timer pill and authoritative start timestamp onto the newly mounted `<model-response>` element and storing final duration under the final visible turn ID.
  - **Preserve Completed Timers on Single-RPC Google Search / Browse / Python / Workspace Turns**: Fix `hasClientOrExternalToolId` in `readIslandElementTurnSnapshot()` (`islandTurnSource.ts`) where Main Chat's `StructuredThinkingCard_turn` Relay fragment omits `toolProcessingState.toolId` (`undefined`), preventing single-RPC server-tool replies from being misclassified as `isMultiStepActuationTurn` and having their `serverE2eMs` and completed timer pills suppressed or removed.
  - **Protect Live `HANDED_OFF` Relay State From 6.2s Stall Self-Healer**: Guard `isRelayTurnRecordSettledInStore()` and `probeAndHealStalledIslandTurn()` (`generationState.ts`) plus the `6_200ms` idle probe (`gemini/index.ts`) against treating Step-1 `completeness.state === "STATE_COMPLETE"` as turn-settled while `response.finalResponse === false` or `clientGenerationState === "HANDED_OFF"`, and traverse past `ChatTurnView`'s `turnRef` up to `ChatTurnExchangeRow` while honoring `isAwaitingTurnPunctualRefresh` (`islandTurnSource.ts`).
  - **Harden Post-Reload Key Persistence & Async DOM Reconciliation**: Persist `authoritativeKeys` in storage, dual-write `mh:<bodyHash>` fallback keys alongside transient `clientLocalTurnId`s in `ResponseTimer` and `MessageTimestamps`, accept Relay Global `turnId`s in `isStableTimerId()` (`responseTimer/helpers.ts`), filter foreign conversation turns during async React `startTransition` chat switches (`0 / 180 / 520ms`), and add a self-healing `MutationObserver` so late-mounted or re-rendered replies never miss their timer pill.

## 0.2.265

- **Keep Live `ResponseTimer` Running During `HANDED_OFF` Client MCP Tool Execution & Page Reloads (`ResponseTimer`, `Gemini Core`, `MessageTimestamps`)**:
  - Override Neon Island's `Xn("HANDED_OFF", false) === "settled"` mapping (`data-turn-status="settled"` and `Xo.isSettled === true` while `clientGenerationState === "HANDED_OFF"` and `finalResponse !== true`) in `readIslandElementTurnSnapshot()` (`islandTurnSource.ts`), `hasActiveThinkingOrToolCall()` (`generationState.ts`), and `Gemini Core` (`gemini/index.ts`), and detect active DOM processing (`thinking-dots-animation`, `chat-turn-thinking[role="status"]`, `spark-acknowledgement-row`, `chat-thought-card`) when no final action bar is mounted so live client MCP tool turns (`Running script`, `Webcodex`, `Ego(lite) MCP`) never drop or hide their running timer pill mid-execution.
  - Scope `isHistoricalColdLoad` strictly to terminal turns (`isTerminal === true`), resolve `el.closest(SEL.modelResponse)` inside `ResponseTimer`'s `onResponseMount` watcher when triggered by nested thinking headers, and seed resumed live timers from `Xo.timestampMs` on mid-turn page refreshes or chat switches so reloading an active `22:12` MCP turn immediately resumes ticking from its true start time.

## 0.2.264

- **Preserve Multi-Step MCP / Agent Wall-Clock Duration & Ensure Missing-Header Replies Always Show Timers (`ResponseTimer`, `MessageTimestamps`, `Gemini Core`)**:
  - Track per-`<model-response>` element start timestamps (`replyElementStartedAt`) in `Gemini Core` (`sites/gemini/plugins/gemini/index.ts`), gate mid-stream `gemini:reply-turn-end` emissions while the same non-terminal `<model-response>` is still actively executing internal MCP/tool steps, raise active turn & response duration ceilings to 6 hours (`6 * 60 * 60_000`), and restrict `turnDuration` / `turnStartedAt` overrides strictly to multi-response sub-turns (`subIndex > 0`), preventing multi-minute or multi-hour single-element MCP turns from resetting to their final synthesis RPC (e.g. `9.6s` / `18:42 - 18:43`).
  - Extract Relay `requestTimestampMicros` and `response.responseTimestampMicros` (`relayWallDurationMs`) in `readIslandElementTurnSnapshot()` (`islandTurnSource.ts`), suppress partial final-RPC `toolsDebugOutput.e2eMs` on external/client actuation turns (`isMultiStepActuationTurn`) while preserving full single-RPC `serverE2eMs` on standard Thinking and Search turns, prevent fallback `.ggpp-response-timer[data-state="done"]` badges from shrinking recorded `endStamps`, and self-heal previously poisoned partial-RPC durations and end timestamps.
  - Display live and completed `.ggpp-response-timer` pills on non-thinking replies (Fast, Flash, Auto direct answers, and image replies without a thinking toggle) via a lightweight `.ggpp-timer-fallback-row` slot that automatically upgrades onto native thinking headers when mounted, expand `SEL.thoughts` and `ResponseTimer` DOM watchers across Neon Island settled/lazy subtrees (`structured-thinking-card-toggle`, `spark-thinking-steps-header`, `chat-thought-card`, `spark-acknowledgement-row`, `subagents-status-row`, `messageContent`, `responseActions`) with post-finalize re-anchoring, and rescue/promote `__new__:mh:<hash>` fallback durations onto permanent server IDs (`r:r_...`).

## 0.2.263

- **Fix Stale User-Prompt Timestamp Mismatch Against Paired Streaming Reply (`18:42` User vs `20:40` Reply) (`MessageTimestamps`, `Gemini Core`)**:
  - Restore lexical `unsafeWindow` resolution (`typeof unsafeWindow !== "undefined"`) in `findExactReactFiber()` (`islandTurnSource.ts`) so Violentmonkey sandboxes read per-element React 19 `TurnContext` (`Xo`) on `<section data-test-id="user-query">`, and fence per-turn Fiber metadata strictly at `ChatTurnExchangeRow`.
  - Inherit paired first `<model-response>` server turn/request IDs onto flat Neon Island `<section data-test-id="user-query">` elements (`:u` namespaced) when `<user-query>` carries no own DOM turn-ID attributes, eliminating repeated-prompt fallback hash collisions in virtualized long chats.
  - Prioritize live unconsumed sends and actively streaming paired replies over fallback hash lookups, filter `resolveConsistentFallbackFromStamps()` by `pairedModelTimestamp`, enforce a 5-minute `pairedModelTimestamp` bound in `resolveUserStoredTimestamp()` across both fallback and stable keys (regardless of `prevTimestamp`), and add a post-loop `user <-> first model` self-healing pass that automatically repairs previously poisoned user timestamps.

## 0.2.262

- **Restore Native Post-Send Composer Keep-Focus (`Gemini Core`, `EditMentions`, `AutoConnectConnector`)**:
  - Remove forced post-send `ed.blur()` / `selection.removeAllRanges()`, the capture-phase `focusin` blur trap, and `html[data-ggpp-post-send-blur="1"]` `caret-color: transparent` suppression so Gemini Web's native post-submit composer focus and blinking caret remain active across `Enter` submits, `Send`-button clicks, `BetterQueue` enqueues, and `AutoConnectors` / `CustomInstructions` intercepted sends.
  - Preserve editor focus when Neon Island's `collapsePill()` runs on a focused empty composer (`$k(rn.current)` internal blur recovery), while keeping post-send in-memory/localStorage draft purging (`clearDraftText`, `gemini_chat_drafts_*`), `InputHistory` `ggppPostSendBlur` draft-restore fencing, and silent background `@`-probe focus cleanup completely intact.

## 0.2.261

- **Ground-Up Webpage-Source Rewrite of Timing & Timestamp Engine (`ResponseTimer`, `MessageTimestamps`, `Gemini Core`)**:
  - **Direct Neon Island React 19 Fiber + Relay Turn Context Inspector (`islandTurnSource.ts`)**: Read Gemini Web's native `ChatTurnView` `TurnContext` (`Xo`: `turnId`, `requestId`, `identity.responseId`, `worldGenClientTurnId`, `timestampMs`, `hasStreamedInMount`, `isColdLoadedTurn`, `isPersistedTurn`, `isSettled`, `isFailed`, `isStopped`, `toolsDebugOutput` `e2eMs`) and `ChatTurnExchangeRow` metadata directly per element (including `<section data-test-id="user-query">` via React 19 Compiler `memoCache` and exact cross-compartment probe lookup without tail-element fallback corruption).
  - **Rewritten Per-Turn `ResponseTimer` & Automatic Client-to-Server Key Promotion**: Replace legacy heuristic timer tracking with deterministic per-turn lifecycle tracking (`[data-testid="structured-thinking-card-toggle"]`, `[data-testid="spark-thinking-steps-header"]`, flat-DOM multi-response subagent `#1` sibling isolation, mid-stream reload continuation from `timestampMs`, and automatic promotion of optimistic `clientTurnId` keys to permanent server `responseId` / `turnId` / `requestId` keys).
  - **Rewritten `MessageTimestamps` Locked in Mathematical Sync with `ResponseTimer`**: Anchor prompt and per-reply start timestamps to authoritative Turn Fiber `timestampMs` (self-healing poisoned reload timestamps and blocking `Date.now()` auto-stamping on cold-loaded/settled turns), and synchronize reply end-time ranges (`start - end`) directly with per-turn `ResponseTimer` `elapsedMs`.

## 0.2.260

- **Roll Back `ResponseTimer` & `MessageTimestamps` Timing Logic to `v0.2.255` Baseline (`ResponseTimer`, `MessageTimestamps`, `Gemini Core`)**:
  - Restore `ResponseTimer` and `MessageTimestamps` (along with core `startedAt`, `duration`, `checkAway`, and stall-clamp timing semantics in `Gemini Core`) verbatim to the stable `v0.2.255` baseline while preserving `Full finish` / `This reply` completion modes on `BetterQueue`, `CompleteToast`, `ResponseNotification`, `ChatListStatus`, `ChatStateFavicons`, and `RecentTopics`.

## 0.2.259

- **Fix Multi-Response Subagent Timer & Reload Timestamp Anomalies (`18:11` + `8m 10s` Mismatch) (`MessageTimestamps`, `ResponseTimer`, `Gemini Core`)**:
  - **Prevent Post-Reload `reconcileLiveTail` From Overwriting Historical Turns With Current Time & Self-Heal Poisoned Stamps (`MessageTimestamps`)**: Track pre-existing route-load elements (`preExistingOnLoadEls`), guard `shouldAutoStampLiveUserQuery()` / `shouldAutoStampLiveModelResponse()` against stamping pre-existing or already-settled `<model-response>` turns after the `2.5s` grace window when reloading during active `Turn 1b` streaming, self-heal any already-persisted late reload timestamps (`stored - fiberTimestampMs > 60s`) back to Neon Island's authoritative React fiber `timestampMs`, and recover missing end timestamps (`18:03 - 18:11`) on completed replies from `.ggpp-response-timer[data-state="done"]` (`data-turn-elapsed-ms`).
  - **Fix Neon Island Flat-DOM Multi-Response Key Collisions & Thinking-Only Fallback Collisions (`ResponseTimer`)**: Resolve logical sibling `<model-response>` elements after the same `<user-query>` (`resolveLogicalTurnModels`) so flat-DOM subagent continuation turns (`Turn 1b`) sharing `requestId` receive `#1`-suffixed keys (`hex:<id>#1`, `r:<id>#1`) without purging `Turn 1a`'s duration, isolate fallback text hashing strictly to `.markdown` body content (ignoring `"Finished thinking"` headers and purging legacy `:idx:` positional keys), and target the exact `responseEl` on `gemini:reply-turn-end`.
  - **Harden `startedAtByConv` & `workflowStartedAtByConv` Against Stale Turn Inheritance (`Gemini Core`, `ResponseTimer`)**: Validate cached conversation/workflow start timestamps against fresh sends and Neon Island turn fiber `timestampMs`, and separate `turnStartedAt` from `workflowStartedAt` on route/mount resumptions.

## 0.2.258

- **Fix `MessageTimestamps` Crash (`ReferenceError: idx is not defined`) on Unstamped Model Replies (`MessageTimestamps`)**:
  - Hoist `const idx = indexOfMsg(el, msgs)` above the `if (!t && info)` block in `MessageTimestamps` `paint()` / `relabel()` so evaluating the multi-turn React fiber `timestampMs` guard (`if (!t) { ... if (idx > 0) ... }`) on unstamped historical or streaming `<model-response>` elements never throws `ReferenceError: idx is not defined` or trips the 10-error plugin circuit-breaker.

## 0.2.257

- **Align Sidebar Chat Status, Tab Favicon & Recent Topics Switcher with `Full finish` / `This reply` Completion Modes (`ChatListStatus`, `ChatStateFavicons`, `RecentTopics`, `Gemini Core`)**:
  - **Selectable Sidebar Status Completion Mode (`waitMode`: `"full"` [Default] vs `"turn"`) & Background Subagent Synthesis Hold (`ChatListStatus`, `Gemini Core`)**: Add `waitMode` (`"full"` default vs `"turn"`, `liveSettings: true`) to `ChatListStatus` and extend `gemini.isAwaitingSubagentSynthesis(targetConvId?)` to inspect per-conversation subagent synthesis state across both foreground and background chats. In **`"full"` (`Full finish`, default)**, active and background sidebar rows hold `"live"` (`Replying...` spinner) across `All subagents completed` -> post-subagent synthesis pauses (`workflowComplete: false`, transient `gemini:generating(false)`, and intermediate Relay `"idle"` / `"unread"` transitions) until `gemini:workflow-complete` / final `workflowComplete: true` (while still yielding immediately to `"waiting"` tool-consent red flags and `"failed"` errors). Switching to **`"turn"` (`This reply`)** updates row status immediately on `gemini:reply-turn-end` (`!isReplyStreaming()`).
  - **Selectable Tab Favicon Completion Mode (`waitMode`: `"full"` [Default] vs `"turn"`) & Continuous Synthesis Spin (`ChatStateFavicons`)**: Add `waitMode` (`"full"` default vs `"turn"`) to `ChatStateFavicons` and drive `compute()`, `188ms` icon rotation polling, and `/app` -> `/app/<id>` route promotion from mode-aware `isBusyForMode()` so the spinning tab favicon (`"rotate"`) never drops to `"idle"` during the post-subagent synthesis gap when `gemini:generating(false)` fires, transitioning cleanly to `"done"` on `gemini:workflow-complete` (or immediately on `gemini:reply-turn-end` in `"turn"` mode).
  - **Recent Topics Switcher Parity (`RecentTopics`)**: Emit `chatListStatus:changed` on direct `paint()` Relay transitions, refresh open `Ctrl+Tab` switcher badges on `gemini:reply-turn-start`, `gemini:reply-turn-end`, and `gemini:workflow-complete`, record final post-subagent synthesis thumbnails on `gemini:workflow-complete`, and align `RecentTopics`'s standalone fallback status resolver with `gemini.isAwaitingSubagentSynthesis(conversationId)`.

## 0.2.256

- **Selectable `This reply` / `Full finish` Modes for `ResponseTimer` & Completion Notifications + Multi-Turn Timestamp Alignment (`ResponseTimer`, `CompleteToast`, `ResponseNotification`, `MessageTimestamps`, `Gemini Core`, `BetterQueue`, `ChatListStatus`, `ChatStateFavicons`)**:
  - **Selectable Timer Mode (`timingMode`: `"turn"` [Default, Aligns with Timestamps] vs `"full"`) & Interactive Timer Pill Menu (`ResponseTimer`)**: Add `timingMode` (`"turn"` default vs `"full"`) to `ResponseTimer` settings and make `.ggpp-response-timer` pills interactive (`pointer-events: auto`, isolated from parent thinking-accordion toggles) so clicking any live or completed timer badge opens a localized 2-option `ui.menu` switcher across `en` / `zh-CN` / `zh-TW` (mirroring `BetterQueue`). In **`"turn"` (`This reply`, default)**, each reply turn finalizes immediately when its own reply stream settles (`gemini:reply-turn-end`), never accumulating silent background subagent wait time into subsequent synthesis replies (`Turn 1b`). In **`"full"` (`Full finish`)**, elapsed time measures full multi-step completion including post-subagent synthesis (`workflowComplete: true`), and both `turnElapsedMs` and `fullElapsedMs` (`fullDurations`) are preserved so toggling modes dynamically updates live and completed badges.
  - **Selectable Completion Notification Mode (`waitMode`: `"full"` [Default] vs `"turn"`) (`CompleteToast`, `ResponseNotification`, `ChatListStatus`, `ChatStateFavicons`)**: Add `waitMode` (`"full"` default vs `"turn"`) to both `CompleteToast` (including an inline `.ggpp-ct-mode-chip` quick-switcher pill directly on toast cards) and `ResponseNotification` (sound chime + desktop system notifications). In **`"full"` (`Full finish`, default)**, completion toasts, chimes, OS notifications, sidebar unread dots, and tab favicons hold across intermediate `workflowComplete: false` / `isAwaitingSubagentSynthesis()` subagent waves (including background `checkAway` chats) until post-subagent synthesis finishes (`workflowComplete: true` / `gemini:workflow-complete`). Switching to **`"turn"` (`This reply`)** triggers notifications immediately on `gemini:reply-turn-end` when each reply finishes.
  - **Per-Reply Stream Lifecycle & Multi-Turn Subagent Timestamp Alignment (`Gemini Core`, `MessageTimestamps`, `BetterQueue`)**: Separate per-reply DOM streaming (`isReplyStreaming()`, `gemini:reply-turn-start`, `gemini:reply-turn-end`, `turnStartedAt` / `turnDuration`) from overall subagent workflow duration (`workflowStartedAt` / `workflowDuration`), recognize `"Gemini encountered a delay processing the request"` timeout banners, prevent non-first `<model-response>` turns from inheriting Turn 1a's logical-turn React fiber `timestampMs` or stale `lastActiveStreamEndAt` stall clamps (`16:34 - 16:34` vs `22m 44s`), and align `BetterQueue` countdown early-send modal/status copy with active `waitMode`.

## 0.2.255

- **Eliminate Abnormal Blank Space in Queue & Shared Popups and Fix Queue Model Menu Parsing (`UI Kit`, `BetterQueue`, `BetterModeSelect`, `Gemini Core`, `Menus`, `ResponseModel`, `AutoConnectConnector`)**:
  - **Omit Empty Leading Icon Gutter on Iconless `ui.menu` Popups & Collapse Blank Modal/Flyout Slots**: Stop `ui.menu()` from unconditionally rendering an empty `16px` `.ggpp-menu-gap` placeholder (`44px` total left indent) when none of the menu entries define a leading icon (fixing the `BetterQueue` `Send timing` and per-message model selector dropdowns), shrink-wrap `.ggpp-menu` width (`width: max-content`) with explicit left-aligned flex resets, collapse empty `.ggpp-q-timer-error:empty`, `.ggpp-modal-body:empty`, and `.ggpp-native-flyout` `:is(.mdc-list-item__start, .leading-container):empty` containers, and tighten `.ggpp-modal-body` bottom padding above `.ggpp-modal-foot`.
  - **Fix Neon Island Tier-First Model Option Parsing & Self-Heal Merged Model Labels (`Code & complex workCarbon` -> `Carbon`)**: Extract distinct leaf text segments in `BetterModeSelect.extractModelOptionMeta()` and CSS flex/grid element boundaries in `Gemini Core` `readableText()` / `extractModelTriggerName()` (as well as `ResponseModel` and `AutoConnectConnector`) so checked `[role="menuitemradio"]` options containing `<svg>` icons never merge sibling `<span>` labels into `"Code & complex workCarbon"` and unchecked tier-first rows without `data-test-id` resolve their true model names (`Helium`, `Neon`, `Carbon`) instead of tier descriptions (`Everyday help`, `Deeper analysis`), while automatically repairing any already-persisted `BetterModeSelect` catalog entries and `BetterQueue` item model labels on startup.

## 0.2.254

- **Fix English Update Toast & Changelog Rendering (`Update UI`, `BetterQueue`, `CHANGELOG`)**:
  - **Pure-English Changelog & Non-Chinese Locale Gloss Sanitizer**: Remove mixed Chinese labels from `CHANGELOG.md` and `BetterQueue` settings metadata so English update toasts and settings panels display clean English copy, and add `sanitizeChangelogNoteForLocale()` to automatically strip bilingual CJK glosses from historical changelog entries when the active UI language is non-Chinese.
  - **Fix Nested Inline Code Rendering Inside Bold Changelog Titles**: Update `renderInlineMd()` and `parseInlineMarkdown()` to parse nested `` `code` `` tokens inside `**bold**` headings into styled inline code pills instead of leaking raw literal backtick characters in the update notification toast and `Updates` changelog modal.

## 0.2.253

- **Fix `BetterQueue` Premature Loop Auto-Send on Subagent Completion & Add Selectable Queue Mode (`"full"` / `"turn"`) (`BetterQueue`, `Gemini Core`)**:
  - **Selectable Queue Send-Timing Mode (`waitMode`: `"full"` [Default] vs `"turn"`)**: Add an interactive mode-switcher pill (`.ggpp-q-mode-chip` opening a localized 2-option popup menu across `en` / `zh-CN` / `zh-TW`) directly in the `BetterQueue` tray header alongside a synced `Send timing` setting in `BetterQueue` preferences (`ctx.setSetting("waitMode", ...)`). In **`"full"` (`Full finish`, default)**, queued Loop messages wait across `All subagents completed` until Gemini's post-subagent synthesis reply (`Turn 1b`) mounts and finishes (displaying `Waiting for full completion…` and a 1-click `Send now` override button, with a `180s` silent-backend safety cap and immediate abort on Stop/error). In **`"turn"` (`This reply`)**, queued messages dispatch `800ms` after the current reply / active subagent wave finishes (`gemini:turn-idle` / `!isCurrentTurnGenerating()`), and switching from `"full"` to `"turn"` mid-hold immediately schedules dispatch.
  - **Fix Subagent Continuation Gap & Parked Launch-Turn Tracking (`Gemini Core`)**: Fix 4 converging bugs that caused premature queue dispatch when subagents completed: (1) preserve active subagent detection on parked `settled` launch turns (`hasRunningSubagents()` now skips only `failed`/`cancelled`/`stopped` turns or scopes with `scopeHasCompletedSubagentsBanner()`, while verifying `thinking-dots-animation` on settled turns resides inside a subagent container); (2) track per-conversation multi-step subagent synthesis lifecycles (`subagentWorkflowByConv`, `isAwaitingSubagentSynthesis()`, `isCurrentTurnGenerating()`, `workflowComplete` on `gemini:response-end`, and `gemini:workflow-complete`) across >20s `<Automated subagent execution update>` / `WAITING_FOR_SUBAGENTS` handoff gaps, `/app` -> `/app/<id>` promotions, and route switches (`leave()`); (3) record `recordSubagentState(true)` inside `computeGeneratingState()` fast polls; and (4) prevent `subagentCompletedSeenAt` from resetting to `0` and bouncing after `COMPLETED_SUBAGENT_MAX_WAIT_MS` (`20s`) expires on the same launch turn, while reading Neon Island `ChatSession` fiber context (`readIslandChatSessionActivity`) to honor `isSubagentAwaitingInput` and live backend streams.
  - **Violentmonkey AI Agent Access (`GM.mcp` / `GM_mcp` / `GM_log`) Integration (`vmMcpBridge`, `userscript.json`)**: Add `@grant GM.mcp`, `@grant GM_mcp`, and `@grant GM_log` plus automatic registration of `ggpp_status`, `ggpp_queue`, `ggpp_settings`, and `ggpp_dom_probe` handlers (`installViolentmonkeyMcpBridge`) so AI agents connected through `@violentmonkey/mcp` (`>= 2.50.6`) can inspect generation/subagent synthesis state, toggle `BetterQueue` `waitMode` (`"full"` / `"turn"`), adjust plugin settings, and probe live DOM on granted Gemini tabs without CDP.

## 0.2.252

- **Fix `1m` Replies Displaying `30m 2s` Timer Anomaly & Auto-Heal Frontend Turns Stuck in Thinking After Backend Completion (`Gemini Core`, `ResponseTimer`, `MessageTimestamps`, `netHook`, `usageObserver`, `TaskThinking`, `DefaultThinkingIndicator`)**:
  - **Automatic Neon Island Stalled-Thinking Self-Healing (`probeAndHealStalledIslandTurn` in `Gemini Core`)**: Uncover Neon Island's native punctual-settlement stall modes (`HANDED_OFF` turns exhausting poll retries or missing `punctualBridge` `refresh_conversation` pushes when `loadedTurnRequestIds` already contains the streaming `requestId`, plus half-open WebChannel `STREAMING`/`WATCHING` turns with `enableFailedTurnCatchUp: false` that have zero polling fallback while the tab stays visible) and add a non-destructive watchdog invoking Neon Island's live React Fiber `refetchTurn({ preserveOnNull: true })` and conversation `refreshTurns()` callbacks (`6s` fast probe after stream end / `hasActiveStream === false`, `18s` exponential-backoff probe on zero-progress streams, `60s` for active Deep Research) plus Relay Store `clientGenerationState` / `clientIsPending` cleanup once footprints settle — healing stuck thinking UI in place without page reloads or composer draft loss.
  - **Eliminate `30m 2s` Runaway & Stale `startAt` Timer Anomalies (`ResponseTimer`, `Gemini Core`, `MessageTimestamps`)**: Clamp stalled-thinking recovery, post-sleep `visibilitychange` catch-up, post-`net:stream-end` DOM lingers, and throttled background `checkAway()` completions (`clampedStall`) to the last real generation activity timestamp instead of inflated wall-clock idle time; invalidate stale `runningByConv` / `ev.startedAt` entries against Neon Island Turn Fiber `timestampMs`, pre-turn idle DOM baselines (`lastIdleTurnByConv`), `350ms` idle route-settle sweeps, regenerate/retry/edit-submit clicks, and away `"drop"` `gemini:response-lost` cleanups; bound post-reload `ggppDurationMs` backfills against >`15m` / >`6×` outlier jumps; and align `MessageTimestamps` `INFLIGHT_MAX_AGE_MS` (`60m`) with `ResponseTimer` `MAX_RUNNING_AGE_MS` (`60m`) to eliminate the `30m 0s` (`22:49` single-timestamp vs `30m 2s` badge) split-brain boundary.
  - **WebChannel Stream-Tee & False-Positive Thinking-Latch Hardening (`netHook`, `usageObserver`, `TaskThinking`, `Gemini Core`, `DefaultThinkingIndicator`)**: Stop `netHook` `shouldInspectFetchBody()` from calling `res.clone()` on WebChannel `executeGraphqlStream?VER=8` `GET` backchannel and control/subscription long-poll streams, release `ReadableStream` reader locks in `finally`, and skip `clone.text()` on streaming endpoints; replace `usageObserver` `r.clone().arrayBuffer()` full-stream RAM buffering with chunk-by-chunk reader draining; guard `TaskThinking` Frame A against ancestor reconnect/resume descriptors and preserve `URLSearchParams` `Content-Type` in `reencodePatchedBody`; and gate `hasActiveThinkingOrToolCall()` / `hasRunningSubagents()` `[data-testid="thinking-dots-animation"]` & spinner checks on `fiberTurn?.isSettled !== true` and `FINISHED_THINKING_LABEL_RE`.

## 0.2.251

- **`DefaultThinkingIndicator` (`defaultThinkingIndicator`, New Plugin — Replace Holiday Snowflake Thinking Animation with Default Three-Dot Indicator & Cross-Plugin Thinking Parity)**:
  - **Native React 19 `SnowflakeThinkingIndicator` Context Neutralizer (`syncSnowflakeThinkingContext`)**: Add `DefaultThinkingIndicator` (`enabledByDefault: true`, `tags: ["Messages", "Appearance"]`) neutralizing Neon Island's seasonal `SnowflakeThinkingIndicator` React Context via a reversible `Object.defineProperty` `_currentValue` / `_currentValue2` trap (immune to `Ar` React Compiler cache-miss re-renders), double-buffered `current` & `alternate` Provider fiber patching, `Ar` `memoCache` updates, and $O(\text{depth})$ bottom-up `thinking-dots-animation` fiber walks across all Island roots (`chat`, `sidenav`, `top-bar`, `canvas`, `immersive`, `artifact`, `dialog`, `[data-lcp-region]`) so all 7 thinking indicator surfaces (`chat-turn-thinking`, `spark-thinking-steps-header`, `structured-thinking-card-toggle`, `subagents-status-row-thinking-indicator`, `spark-acknowledgement`, and `optimistic-steering-thinking`) mount Google's native `<Q>` Lottie three-dot indicator (`thinkingDots`), restoring the writable descriptor and lazy snowflake renderer immediately on disable without reload.
  - **Zero-Frame Mid-Stream CSS Inverse Morph & High-Contrast Hardening (`DEFAULT_THINKING_INDICATOR_CSS`)**: Immediately morph any already-mounted `[data-testid="thinking-dots-animation"][data-thinking-variant="snowflake"]` instance into the exact `4/28` (`14.29%`) default `on-surface` (`--x13pcbat`) three-dot indicator (`scale: 0.7937` inverse of the `1.26×` snowflake orbit expansion, `18%` `aspect-ratio: 1 / 1` circular `currentColor` dots, `.xzttl6h.xzttl6h` & `forced-colors: active` `CanvasText` overrides, 3D tumble suppression, and hidden snowflake `<svg>` paths) with zero flicker.
  - **Cross-Plugin Thinking Indicator Coverage (`Gemini Core`, `ResponseTimer`)**: Add `[data-testid="thinking-dots-animation"]`, `[data-testid="subagents-status-row-thinking-indicator"]`, and `[data-testid="spark-acknowledgement"]` (`PRE_ACK_DOTS`) recognition to `hasActiveThinkingOrToolCall()`, `SUBAGENT_SPINNER_SEL`, and `isProgressElement()` in `generationState.ts`, and strip inline `<style>` noise alongside `<svg>` in `ResponseTimer`'s button-label fallback.

## 0.2.250

- **Align Streaming Sidebar Row Menu to All 5 Native Neon Island Actions & Fix Delete Trash-Icon Color (`ChatListStatus`, `Gemini Core`)**:
  - **Full 5-Item Native Action Parity (`Share`, `Pin`/`Unpin`, `Rename`, `Mark as unread`/`Mark as read`, `Delete`)**: Add real Relay-backed `Pin` / `Unpin` (`push_pin` / `unpin` in `Luminous Symbols`, optimistic `ClientConversation.pinned` update + authenticated `usePinConversationMutation` GraphQL execution with dynamic script-chunk hash discovery, error rollback, and native snackbar feedback) and `Mark as unread` / `Mark as read` (`mark_chat_unread` / `mark_chat_read` in `Google Symbols`, wired directly to Neon Island's live `setConversationUnread` hook on each row fiber's `memoCache` with `unreadMetadata.unreadTurnCount` store fallback); support inline rename (`onStartInlineRename`) when `renameMode === "inline"`; align English label `"Share"` / Simplified Chinese `"分享"` / Traditional Chinese `"共用"` and notebook glyph `"notebook"` (`20×20`) 1:1 with Neon Island `Sl`.
  - **Delete Trash-Icon Red Color, `unreadTurnCount` Detection & Open-Menu Tooltip Guard**: Fix CSS cascade where `.ggpp-cls-native-item-icon { color: inherit !important }` overrode `.ggpp-cls-danger` so both Delete's trash icon and label render in `rgb(255, 76, 69)` (dark) / `rgb(217, 48, 37)` (light); suppress overlapping Base UI row tooltips while `.ggpp-cls-native-menu` (`z-index: 2147483647`) is open; and recognize `unreadMetadata.unreadTurnCount` across `ChatListStatus` and `Gemini Core` `generationState`.

## 0.2.249

- **1:1 Native Neon Island Appearance Parity for Streaming Sidebar Row 3-Dot Button & Popup Menu (`ChatListStatus`, `Menus`, `NoShareLink`)**:
  - **24×24 Transparent-Background Circular 3-Dot Button (`.ggpp-cls-menu-btn`)**: Fix `[style*='--x-width'] > .ggpp-cls-menu-btn` stretching to the full `32px/36px` row height into a grey vertical oval pill; lock `.ggpp-cls-menu-btn` to exact `24×24` (`border-radius: 9999px`, centered via `left: 50%; top: 50%; transform: translate(-50%, -50%)`), remove non-native `10%` grey hover/expanded fill (`background: transparent !important`, `opacity: 0.89` on row hover -> `1` on button hover / `aria-expanded="true"`), and render the native `20px` `Luminous Symbols` `more_vert` ligature (`wght 320, opsz 20, ROND 100`).
  - **1:1 Native Base UI Conversation Menu (`.ggpp-cls-native-menu`) & Cross-Plugin Integration**: Replace `ui.menu()` (GG++ internal settings dropdown) with a native-spec `<div data-base-ui-portal><div role="menu" class="ggpp-cls-native-menu">` (`width: 240px`, `border-radius: 28px`, `padding: 8px`, `rgb(31, 31, 31)` dark / `rgb(255, 255, 255)` light, `0 0 20px rgba(0, 0, 0, 0.28)` shadow, `+4px` bottom offset, `37px` item height, `20px` item radius, `13px/21px` `Google Sans Flex` labels, `8%` neutral hover capsule, `rgb(255, 76, 69)` dark / `rgb(217, 48, 37)` light `Delete` icon & label, `20×20` `Luminous Symbols` / `Google Symbols` ligatures `share_2` / `edit` / `note_stack_add` / `check_box` / `delete`, and no spurious `Select` row during `clientIsPending` streaming); align `Menus`-injected Neon Island item icons (`Export…`) to `currentColor` instead of legacy `--mat-menu-item-icon-color`; and add `data-test-id="share-button"` + `NoShareLink` `.ggpp-cls-native-*` support so `NoShareLink` hides `Share conversation` at Frame 0.

## 0.2.248

- **Fix Mid-Turn `ResponseTimer` Freezes, Composer-Input Resume/Re-Freeze, `1m` Badge Jitter & Cross-Plugin Fiber/Relay Stale State (`Gemini Core`, `ResponseTimer`, `MessageTimestamps`, `ChatListStatus`, `CompleteToast`, `ResponseNotification`, `SubagentPill`)**:
  - **Neon Island `HANDED_OFF` / Dynamic `SparkThinkingSteps` Active Turn Tracking (`Gemini Core`)**: Keep `hasActiveThinkingOrToolCall()` active across background-task handoffs (`data-turn-status="pending" | "streaming"`, live `[data-testid="chat-turn-thinking"][role="status"]` dynamic step headers without `"Thinking..."`, `[data-testid="spark-thinking-steps"][data-progressive-mode]:not([data-progressive-mode="false"]):not([data-progressive-mode="off"])`, Turn Fiber `Xo` `isAwaitingTurnPunctualRefresh` / `deepResearchInProgress` / `isSettled === false`, and composer `agentBusy`) when Neon Island hides both Stop and Send buttons (`Za = null`), without letting `ISLAND_MAX_ACTIVE_TURN_AGE_MS` suppress live DOM status on >60-minute turns; block `hasLiveSteerOrPendingContinuation()` from reviving `isGenerating()` when typing in the composer on `stopped` / `failed` / `settled` turns; add `aria-disabled` / `aria-busy` / `data-state` / `data-turn-status` / `data-progressive-mode` / `role` to `mo` `attributeFilter`; and preserve `startedAt` across unsettled mid-turn pauses (`lastUnsettledFinishByConv` with `lastRespEl` isolation and `/app` -> `/app/<id>` promotion).
  - **Eliminate `1m` Timer Jump, Premature `17:54 - 17:58` End-Timestamp Persistence & `/app` Promotion Drops (`ResponseTimer`, `MessageTimestamps`)**: Immediately re-attach `active.badge` without `650ms` throttle when React reconciles `spark-thinking-steps-header`, purge stale partial `durations[k]` and `dataset.ggppDurationMs` on same-turn resume, protect authoritative live-measured finalized timer durations from rounded timestamp overwrites, and migrate `lastFinishedByConv` / `pendingCompletedByConv` / `unstampedEndByConv` on `/app` -> `/app/<id>` promotion; cancel `MessageTimestamps` `300ms` delayed `applyEnd` on resume/send/route switch, skip `stampEnd` on `pending`/`streaming` tails, and purge premature `endStamps[k]` + `inflightModelEndKey` whenever an unsettled turn resumes.
  - **Eliminate React 18/19 Double-Buffered Stale Fiber Caches & Collapsed-Sidebar Relay Blind Spots (`Gemini Core`, `ChatListStatus`, `CompleteToast`, `ResponseNotification`, `ResponseTimer`, `SubagentPill`)**: Remove direct Fiber-object caching in `readIslandComposerAgentBusy` and replace `draftHostFiberCache` with depth-windowed live-fiber lookup (`draftHostDepthCache`) so React `current <-> alternate` commits never read stale `agentBusy` or draft route keys; seed `cachedSidebarRelayEnv` from `[data-test-id="model-response"]` / `[data-chat-island-root]` / `[data-chat-composer-dock]` when the sidebar is collapsed and share it with `ChatListStatus.readRelayConversationStateById` / `rowStillSpinning`, `CompleteToast`, `ResponseNotification`, and `ResponseTimer` (`rowShowsGeneratingActivity`); and treat `data-turn-status="settled" | "failed" | "cancelled" | "stopped"` scopes without `chat-response-action-bar` as finalized in `SubagentPill`.

## 0.2.247

- **Fix Premature/False `CompleteToast` Popups on Chat Switch & Eliminate Sidebar/Xray Main-Thread Freezes (`Gemini Core`, `netHook`, `CompleteToast`, `ResponseNotification`, `ChatListStatus`, `BetterSidebar`)**:
  - **Neon Island WebChannel & Relay `clientIsPending` Background Completion Accuracy**: Filtered WebChannel `executeGraphqlStream?VER=8` transport control frames (`headers=`, `initialRequest`, `graphqlSubscriptionChatTransportSubscription`, `USER_INITIATED_DISCONNECT`, `gsessionid=`), treated XHR `abort`/`status === 0` as stream errors rather than completions, restricted `net:chunk` emissions strictly to reply streams (ignoring read-only `executeQuery` fetches), and added cross-world/Xray $O(1)$ Relay Store `clientIsPending` / `CLIENT_CONVERSATION_STATE_RUNNING` status checks (`readRelayConversationState`, `rowShowsGeneratingActivity`) across `leave()`, `checkAway()`, `CompleteToast`, and `ResponseNotification` so switching chats never pops premature or idle completion toasts while genuine background completions notify reliably.
  - **Eliminate Global `:has()` Style Recalc Storms, Cross-Plugin Observer Ping-Pong & Repeated Xray Fiber Walks**: Replaced quadruple-chained sidebar `:is(div, li):not(:has(...)):has(...):not(:has(input, textarea, [contenteditable]))` CSS selectors in `ChatListStatus` with flat row/editing attribute selectors, prioritized $O(1)$ `readRelayConversationStateById` hash lookups and zero-reflow idle-row short-circuiting in `paint()`, capped fiber discovery depth with `draftHostFiberCache` memoization, ignored Neon Island's idle hidden `<input type="file">` attribute churn in global `MutationObserver`s, and isolated `ChatListStatus` / `BetterSidebar` own-node mutations.

## 0.2.246

- **Post-Send Draft Resurrection Fix**: Purged Neon Island's dual in-memory draft caches (`Rr.draftsCache` + `useDraftPersistence` `ge.current` Map, `K.current` Set, and deferred `toolMentions` ref) alongside `gemini_chat_drafts_*` localStorage (`StorageEvent` invalidation, `selectedFiles` + `toolMentions` support); resolved React 19 `f.ref.current`, Firefox/Zen Browser `wrappedJSObject` Xray targets, and isolated-sandbox `unsafeWindow.document` fibers; called `notifyUserInput()` before `clearDraftText()`; fenced post-send blur/clear timers across route switches; and synced post-send draft caches in `AutoConnectors`, `CustomInstructions`, and `BetterQueue` (including `/app` -> `/app/<id>` promotion) without resetting `PreferTask` or other chats' unsent drafts.

## 0.2.245

- **Fix Sidebar Spinning Conversation Rows Showing `"In progress"` Tooltip Instead of 3-Dot Actions Button or Ignoring Hover Completely (`ChatListStatus`, `Gemini Core`)**:
  - **Fallback 3-Dot Actions Menu Button While Streaming (`clientIsPending: true`)**: Neon Island's sidebar row controller (`useConversationItemRowController`) empties `allowedActions` and completely unmounts `<button data-test-id="actions-menu-button">` whenever `clientIsPending === true` during an active turn — causing `CLIENT_CONVERSATION_STATE_RUNNING` rows to keep `dotHidden: false` and pop up Base UI's `"In progress"` tooltip on hover without a 3-dot button, and causing `clientIsPending` rows whose `conversationState` hasn't flipped to `RUNNING` yet (showing `.ggpp-cls[data-s="live"]` with `pointer-events: none`) to have zero reaction on hover. `ChatListStatus` now mounts a native-aligned `.ggpp-cls-menu-btn` (`24×24`, `16px` trailing centerline, auto-yielding once Neon Island remounts `actions-menu-button`) wired directly to Neon Island's live `ConversationActionDialogsHost` React context (`openShareDialog`, `openRenameDialog`, `openNotebookDialog`, `openDeleteDialog`) and bulk selection (`Select`).
  - **Hover Swap, Base UI Badge Tooltip Dismissal & Collapsed-Rail CSS Hardening**: Remove `:not([data-pending='true'])` from sidebar hover-reveal selectors; hide all overlapping `[style*='--x-width'] > :not(button):not(:has(button))` right-slot badges/spinners/dots (`opacity: 0 !important; visibility: hidden !important; pointer-events: none !important;`, while preserving pinned chats' separate left-side status badge) and dismiss any open `aria-describedby` / `badgeLabel` Base UI badge tooltip when hovering a row with a 3-dot button; enable `pointer-events: auto` on `.ggpp-cls` only on uncommitted optimistic rows that have no conversation ID or 3-dot button yet so `"Replying…"` still shows; add `!important` to `.hovered-trailing-content` hover reveal; and drop broad `[data-sidenav-island-root] > *` / `bard-sidenav > *` wildcards from collapsed-rail rules.
  - **Hover-Concealed Native Spinner Stability, `SEL.sidenav` `[data-test-id='side-nav']` & React 19 `firstContext` Relay Discovery**: Keep `isShownStatus()` and `rowShowsNativeSpinner()` stable when a mounted native `[style*='--x-width']` spinner is temporarily concealed (`opacity: 0` / `visibility: hidden`) by row hover (preventing 500ms `paint()` duplicate `.ggpp-cls` injection or false away-completion triggers), add `[data-test-id='side-nav']` and `[data-testid='side-nav']` to `SEL.sidenav` so `ChatListStatus` and `BetterSidebar` `MutationObserver`s attach on current Neon Island DOM, and read `cur.dependencies.firstContext` in `readIslandRowRelayState()` for React 19 Relay environment resolution.

## 0.2.244

- **Comprehensive Analogous Composer, Inline-Edit, Persisted Attachment Draft, Native Quote & `data-test-id`/`data-testid` Hardening (`Gemini Core`, `AutoConnectors`, `CustomInstructions`, `BetterQueue`, `InputHistory`, `ResponseTimer`, `MessageTimestamps`, `AutoRetry`, `ThinkingPanel`, `RecentTopics`, `ChatBar`)**:
  - **Inline Turn-Edit Send Isolation (`Gemini Core`, `AutoConnectors`, `CustomInstructions`, `BetterQueue`, `InputHistory`, `ResponseTimer`, `MessageTimestamps`)**: Export `isMainComposerSendButton()` (and `NON_MAIN_COMPOSER_ANCESTOR_SEL`) excluding inline turn-edit containers (`[data-testid="user-prompt-bubble"]`, `.user-query-container`, `.query-edit-container`, `[data-chat-scrollport]`, `user-query`, `[data-ggpp-silent-mask]`) across every `click` and `pointerdown`/`mousedown`/`touchstart` Send listener — preventing inline turn-edit Save/Update clicks from hijacking, rewriting, queueing, or wiping the main bottom composer's text or staged attachments.
  - **Persisted Attachment Draft Purge, React Fiber `uploadsPending` / `isPendingUploadSubmit` & Native Quote Post-Send Recovery (`Gemini Core`, `QuoteHelper`)**: Purge stale `attachments` entries in `gemini_chat_drafts_*` when `clearAttachments: true` (preventing already-sent images from resurrecting on chat switch or reload); read live Neon Island React Fiber `uploadsPending` and `isPendingUploadSubmit` flags alongside DOM progress spinners in `composerHasPendingAttachmentUpload()` and fall back to `onPillExpandedChange(false)` for `collapsePill`; broaden `composerHasQuoteBanner()` and add `>=2200ms` post-send native quote banner cleanup (`clearComposerNativeQuote()`) in `scheduleBlurWhenComposerClears()`; and support `[role="button"]` close controls plus `清除`/`清空`/`舍弃`/`捨棄` & `引导`/`引導` (`Steer`) labels.
  - **Attachment-Safe `{ skipPaste: true }` in `InputHistory` & `BetterQueue` Rollbacks + `data-testid`/`data-test-id` Full Symmetry**: Pass `{ skipPaste: true }` in `InputHistory` (`ArrowUp`/`ArrowDown`/`Esc`) whenever attachments are staged and clear queued files before restoring drafts on `BetterQueue` rollback (plus `touchstart` & `ggppRewriting` guards); add `"unsafeWindow"` to `userscript.json` `grants`; and pair `data-testid` / `data-test-id` across `Gemini Core` `SEL`, `generationState`, `AutoRetry`, `ThinkingPanel`, `RecentTopics`, and `ChatBar`.

## 0.2.243

- **Fix Post-Send Images Stuck in Composer & Cross-Plugin Deferred Attachment Upload / Reset Hardening (`Gemini Core`, `AutoConnectors`, `CustomInstructions`, `BetterQueue`, `EditMentions`, `AutoConnectConnector`, `PreferTask`, `ChatStateFavicons`, `AutoRetry`)**:
  - **`Gemini Core` (Deferred Upload `snapshotToken` Preservation, `resetAfterSend` + Neon Island `<li>` Sibling Remove-Button Recovery & Expanded Attachment Detection)**: Fix `scheduleBlurWhenComposerClears()` prematurely running `setEditorElementText(ed, "")` at `540ms–1100ms` while an attachment send is awaiting Neon Island's `"deferred-no-cooldown"` upload callback — which previously incremented Lexical's `getSendSnapshotToken()` and caused Neon Island's deferred `resetAfterSend()` to abort clearing `attachmentState`, leaving `<div data-test-id="attachment-tile">` / `<div data-testid="attachment-tile">` permanently stuck in `[data-chat-composer-dock]`; add `composerHasPendingAttachmentUpload()` and `clearComposerStagedAttachments()` (invoking `ref.current.resetAfterSend()` when reachable via `wrappedJSObject` / main world and falling back to Neon Island's `<li>` sibling `<button aria-label="移除/Remove ...">close</button>` plus `<input type="file">` reset, retrying at `3100ms` if needed and never blurring unaccepted failed sends); and expand `composerHasStagedAttachments()` to cover `[data-test-id="attachment-tile"]`, `[data-testid="attachment-tile"]`, and Drive/Photos `googleusercontent.com` preview thumbnails while strictly excluding `[data-ggpp-silent-mask]` and GG++ own nodes.
  - **`AutoConnectors` & `CustomInstructions` (No Synthetic `ClipboardEvent("paste")` or Duplicate `Enter` During Attachment Sends, `8s` Upload Wait, Newly-Pasted Image Protection & `window`-Capture Speculative Pointer Guard)**: Force `{ skipPaste: true }` when rewriting text alongside staged attachments so synthetic `ClipboardEvent("paste")` never collides with Gemini's paste/attachment pipeline; wait up to `8000ms` for deferred image uploads to commit, skip synthetic `Enter` retry when `clicked && hadAttachmentsBefore` (preventing Neon Island's upload-guard abort `$p()`), guard rollback against `composerHasPendingAttachmentUpload()`, sweep surviving sent attachment tiles via `clearComposerStagedAttachments()` while latching `attachmentsClearedOnce` and incrementing `userInputSeq` on `paste` / `drop` / `<input type="file"> change` so `+240ms` / `+680ms` timers never wipe a newly pasted next-message image, move `pointerdown` / `mousedown` / `touchstart` speculative send-pointer suppression to `window` capture (including `inFlight`), and bring `CustomInstructions` to full send-pipeline parity with `AutoConnectors`.
  - **`BetterQueue`, `EditMentions`, `AutoConnectConnector`, `PreferTask`, `ChatStateFavicons` & `AutoRetry` (Cross-Plugin Attachment Lifecycle Parity)**: Unify `BetterQueue`'s attachment detection and removal on `composerHasStagedAttachments()` / `clearComposerStagedAttachments()` (supporting Neon Island `<li>` sibling remove buttons on manual click, enqueue clear, and post-send draft-restore guards, and blocking duplicate synthetic `Enter` during queued attachment sends); block `EditMentions` and `AutoConnectConnector` silent `@` composer probes whenever an attachment is staged with empty text; and recognize image-only / attachment-only drafts across `PreferTask` (never clicking `Chat | Task` while an image is staged), `ChatStateFavicons` (`"ready"` draft state on `paste` / `drop` / `change`), and `AutoRetry` (never clicking Retry over a staged attachment).

## 0.2.242

- **Fix `AutoConnectors` Picker Downward Scrolling, Row Flex-Shrink Collapse & Full Relay Connector Discovery (`AutoConnectors`, `AutoConnectConnector`, `EditMentions`, `UI`, `Menus`, `Settings`, `BetterMentions`, `CustomInstructions`)**:
  - **`UI` & `AutoConnectors` (`flex-shrink: 0` `40px` Row Height Preservation, `.ggpp-ac-list` Scroll Container & Touch `pan-y` Unlock)**: Fix `.ggpp-menu-item` (`all: unset`) missing `flex-shrink: 0` and `min-height: 40px` — which previously caused Flexbox to crush 10+ `.ggpp-ac-option-row` items down to `22.4px` inside `260px` (`scrollHeight === clientHeight === 260`, leaving `scrollTop` stuck at `0` with zero downward scrolling); introduce `.ggpp-ac-list` (`max-height: min(320px, calc(100vh - 240px))`, `min-height: 0`, `overflow-y: auto`, `overscroll-behavior: contain`, and always-visible subtle scrollbar thumb); move `touch-action: none` from `.ggpp-ac-option-row` (`touch-action: pan-y`) onto `.ggpp-ac-drag-handle` (and scope touch pointer-drag initiation to the grip handle) so mouse wheel, trackpad, and touch vertical scrolling all work smoothly.
  - **`AutoConnectors`, `AutoConnectConnector` & `EditMentions` (Full Relay Store `enabledTools` Discovery & Non-Destructive `@` Popup Merge)**: Add `extractEnabledConnectorsFromRelayStore()` reading `assistant_lamda_GetMentionableToolsResponse.enabledTools` (and `logoUri` / `logoUriDarkMode`) across both `CONNECTED_APPS_SURFACE_MAIN_CHAT` and `CONNECTED_APPS_SURFACE_REMY` while strictly excluding `disabledTools`, so all installed connectors beyond Gemini `#at-mentions-v2-panel`'s 6-item `"Type to search for more"` DOM cap appear immediately; mark `#at-mentions-v2-panel` / search-hint popups as `isTruncatedPopup: true` so opening an unfiltered `@` popup merges rather than destructively wiping previously discovered connectors.
  - **Cross-Plugin Scroll Hardening (`UI`, `Menus`, `Settings`, `BetterMentions`, `CustomInstructions`, `EditMentions`)**: Add `flex: 1 1 auto; min-height: 0; overscroll-behavior: contain` to `.ggpp-modal-body`, `min-height: 0` to `.ggpp-pane`, `flex-shrink: 0` to `.ggpp-em-row`, `overscroll-behavior: contain` across `.ggpp-menu`, `.ggpp-native-flyout`, `.ggpp-pane-body`, `.ggpp-bm-revealed-group`, and `.ggpp-bm-lib-grid`, and bounded `overflow-y: auto` scrolling to `CustomInstructions`'s preset chooser modal.

## 0.2.241

- **Fix Multi-Navigation `PreferTask` Auto-Selection Failure & Cross-Plugin SPA Transition / Silent `@` Probe Races (`PreferTask`, `Gemini Core`, `CustomGreeting`, `ChatStateFavicons`, `AutoRetry`, `NoStarters`, `HideAgentEntry`, `BetterComposer`, `BetterModeSelect`)**:
  - **`PreferTask` (Delayed React 19 Turn Unmount Survival, Dynamic `[role="tablist"]` Re-Observation, Silent `@` Probe / Outgoing Draft Immunity & All New-Chat Entry Paths)**: Stop prematurely locking `sessionSettled = true` and disconnecting `scopedMo` when outgoing conversation turns remain mounted for `>320ms` during React 19 `startTransition` (`/app/<id>` → `/app`), settling on `hasTurns` only after zero-state toggle interaction in the current session (`firstToggleSeenAt > 0 || autoClicksInSession > 0`) and extending session boot ticks (`120ms, 320ms, 700ms, 1400ms` / `8s` watch ceiling); watch dynamic `[role="tablist"]` and `[jslog^="370080;"]` nodes alongside persistent `[data-chat-island-root]` shells and auto-reopen sessions when a previous `settledToggleEl` unmounts without user override; defer during `data-ggpp-silent-composer` / `data-ggpp-rewriting` `@` mention probes and pause non-destructively on outgoing route drafts unless the user actively typed/pasted in the current home session; support `Cmd+Shift+O` / `Ctrl+Shift+O`, fix `.ggpp-sb-plus` (`BetterSidebar` `+`), accept programmatic `gemini:new-chat` resets, and decouple `pointerdown` override detection from `click` New Chat triggers.
  - **`Gemini Core`, `CustomGreeting`, `ChatStateFavicons`, `AutoRetry`, `NoStarters`, `HideAgentEntry`, `BetterComposer` & `BetterModeSelect`**: Subscribe to Chromium Navigation API `currententrychange` alongside `history.pushState`/`replaceState`, emit `gemini:new-chat` across same-URL `/app` clicks, `Cmd+Shift+O` / `Ctrl+Shift+O`, and `gemini.navigate(gemini.newChatUrl())` (clicking `new-chat-button` even with 0 turns), and fast-exclude outer layout `[role="region"]` shells (`bard-sidenav`, `[data-chat-container]`, `[data-chat-island-root]`, `[lcpregion]`) in `SEL.userQuery`; guard `ChatStateFavicons` draft detection and `AutoRetry` against `data-ggpp-silent-composer` `@` probes; and add `[role="tablist"]` watching plus post-route settle ticks + `gemini:new-chat` re-sync across `CustomGreeting`, `NoStarters`, `HideAgentEntry`, `BetterComposer`, and `BetterModeSelect`.

## 0.2.240

- **Fix Base UI `Chat | Task` Switcher Collapse & Cross-Plugin Attribute Selector Collisions (`SlimScrollbar`, `Cleaner`, `ChatListStatus`, `Settings`)**:
  - **`SlimScrollbar` (`[data-orientation]` Base UI `Tabs` Collision Fix & StyleX `scrollbar-width: none` Preservation)**: Remove the broad `[data-orientation="horizontal"]:has(> [data-orientation="horizontal"])` and `[data-orientation="vertical"]:has(> [data-orientation="vertical"])` fallback selectors that collided with Base UI oriented primitives (`<Tabs.Root data-orientation="horizontal"> > <Tabs.List role="tablist" data-orientation="horizontal">`, collapsing Neon Island's `Chat | Task` segmented pill into an `8px` / `3px` strip), replacing them with strict `<ScrollArea.Scrollbar>` selectors (`[data-id$="-scrollbar"]`, `[role="scrollbar"]`, and `.base-ui-disable-scrollbar ~ [data-orientation="..."]:not([role]):not([data-activation-direction]):has(> [data-orientation="..."]:not([role]):only-child:empty)`) and `:not([role]):empty` thumb guards; remove the blanket `scrollbar-width: auto !important` override so Gemini Neon Island's StyleX `scrollbar-width: none` containers without `.base-ui-disable-scrollbar` never sprout unwanted native scrollbars.
  - **`Cleaner`, `ChatListStatus` & `Settings` (Cross-Plugin Attribute & Zero-State Selector Hardening)**: Protect `chat-spark-toggle`, `[role="tablist"]`, and `[role="tab"]` inside `Cleaner`'s `SAFE_CONTAINER_GUARD` and `PROTECTED_DESCENDANT_SEL` on the home zero-state screen; scope `ChatListStatus`'s `[data-collapsed="true"]` action-menu and badge suppression rules strictly to sidenav roots so non-sidenav `[data-collapsed="true"]` cards/accordions in chat never hide menu buttons; and scope `settings.css` and `SlimScrollbar` collapsed-rail `:has([data-collapsed="true"])` checks to direct/sidenav-root collapsed attributes so collapsed folders inside an expanded sidebar never trigger collapsed-rail rules.

## 0.2.239

- **Hide Built-In Google Recommended Apps & Persistent Connector Dismissal (`AutoConnectors`, `ConnectorIcons`, `BetterMentions`)**:
  - **`AutoConnectors` (`hideRecommended` Default-On Filter, Inline Modal Toggle & Persistent `hiddenCatalog`)**: Hide built-in 1P Google Workspace and Gemini recommended apps (`@Google Chat`, `@Google Slides`, `@Google Docs`, `@Google Sheets`, `@Google Drive`, `@Gmail`, `@Gemini Notebook`, `@Verify AI`, etc. across EN / `zh-CN` / `zh-TW`) at the top of the `"Auto connectors for this chat"` picker by default (`hideRecommended: true`, `liveSettings: true`), while keeping any currently selected or manually added connector visible; add a one-click inline footer toggle (`Show Google (N)` ↔ `Hide Google` / `显示推荐 (N)` ↔ `隐藏推荐` / `顯示推薦 (N)` ↔ `隱藏推薦`) synced directly with `ctx.setSetting("hideRecommended", ...)`; persist per-row `×` dismissals in `hiddenCatalog` (with one-click `Restore (N)` / `恢复 (N)` and auto-unhide on manual `Add`) so `discoverNow()` never resurrects dismissed items; and read live `BetterMentionsApi.getState().hidden` before `fallbackMentionState`.
  - **`ConnectorIcons` & `BetterMentions` (Exact 1P Classifier, Crisp `Google Chat` / `Gemini Notebook` / `Verify AI` Icons & Optional `@` Popup Filter)**: Export `BUILTIN_GOOGLE_RECOMMENDED_NAMES` and `isRecommendedGoogleConnector()` using exact branded-name matching so custom 3P MCP connectors (e.g. `Webcodex`, `Mini Rdc`, `Ego(lite) MCP`, `Google Cloud MCP`, `Chat MCP`) are never falsely matched; add crisp vector icons and `zh-TW` aliases for `Google Chat`, `Google Meet`, `Google Forms`, `Google Contacts`, `Gemini Notebook`, and `Verify AI`; and add opt-in `BetterMentions.hideRecommended` (`default: false`, auto-revealed when searching or via the popup hidden bar).

## 0.2.238

- **Cross-Plugin Scrollbar, Connector Chip & Sidebar Blind-Spot Sweep (`SlimScrollbar`, `ThinkingPanel`, `ConnectorIcons`, `CustomInstructions`, `Gemini Core`, `RecentTopics`, `BetterSidebar`, `ChatListStatus`, `CompleteToast`, `NativeFlyout`)**:
  - **`SlimScrollbar` & `ThinkingPanel` (`#ggpp-layer` Panel Parity, Chromium 121+ `scrollbar-width` Unblocking, Base UI Sibling `autoHide` & Thumb Right-Alignment)**: Remove `:not(#ggpp-layer)` exclusion so GG++'s own scrollable modals, Settings grids, CSS editors, flyouts, and connector pickers share the sleek `3px` scrollbar alongside Gemini surfaces (while keeping `.ggpp-cats`, `.ggpp-ct-stack`, `.ggpp-rt-panel`, `.uspp-tabs`, `.base-ui-disable-scrollbar`, and `.gds-sidenav-list` hidden); include `html` root scrollbars in `"all"` scope; gate `ThinkingPanel`'s `scrollbar-width: thin` behind `@supports not selector(::-webkit-scrollbar)` and force `scrollbar-width: auto !important` under `@supports selector(::-webkit-scrollbar)` so Chromium 121+ never disables `::-webkit-scrollbar`; right-align Base UI thumbs via `margin-inline-start: auto; align-self: flex-end` across block and flex tracks; and fix `autoHide` reveal on Base UI sibling `<ScrollArea>` viewports, portals, dialogs, and active drags.
  - **`ConnectorIcons`, `CustomInstructions`, `Gemini Core` & `RecentTopics` (Uniform Coalesced Gap, Lexical Chip Preservation & Mention Text Parity)**: Remove the extra space glyph from `[data-ggpp-ci-row="cont"]::after` (`content: ""`) and align compact `.ggpp-ci-chip-enhanced` / `.ggpp-ci-badge` `padding: 2px 4px; border-radius: 6px` so coalesced split-`<p>` connector rows have uniform `4px` icon-to-icon rhythm; preserve real Lexical `@Connector` chips via `bindLexicalConnectors()` when `CustomInstructions` applies a preset without active `AutoConnectors`; and preserve `.ggpp-ci-chip-enhanced` / `.ggpp-ci-chip-native` in `Gemini Core` fallback `messageText()` and `RecentTopics` user-message previews.
  - **`BetterSidebar`, `ChatListStatus`, `CompleteToast` & `NativeFlyout`**: Guard `BetterSidebar` bulk-select `.ggpp-sb-check` against overlapping inline rename inputs, disable pointer events on hidden `opacity: 0` `.ggpp-sb-plus` buttons, and add `[data-collapsed="true"]` collapsed-rail parity; hide nested `.ggpp-cls` badges on row hover/focus/open-menu and suppress `.ggpp-cls` + inflated link padding on collapsed `52px` rails in `ChatListStatus`; pin `CompleteToast`'s `"Dismiss all"` / `"全部关闭"` bar with `position: sticky; top: 0` + `overscroll-behavior: contain`; and add `.ggpp-rt-panel::-webkit-scrollbar { display: none }` + `NativeFlyout` `.mat-mdc-menu-item-text` ellipsis truncation.

## 0.2.237

- **New `SlimScrollbar` Plugin & Default Standalone Connector Icon Row (`SlimScrollbar`, `ConnectorIcons`, `AutoConnectors`)**:
  - **`SlimScrollbar` (New Plugin — Sleek `3px` Thin Sidebar & Page Scrollbars)**: Add `SlimScrollbar` (`enabledByDefault: true`, `liveSettings: true`, `tags: ["Appearance", "Navigation"]`) slimming both Neon Island's Base UI custom `<ScrollArea.Scrollbar>` (`12px` track / `8px` solid thumb → `3px` low-contrast Material 3 pill expanding to `4px` on hover inside an `8px` transparent drag hit-zone) and Gemini's `12px` native `::-webkit-scrollbar` bars (`2px–8px` thickness slider, `"All Gemini scrollbars"` / `"Left sidebar only"` scope selector, and `"Subtle until hover"` auto-fade toggle), while preserving intentionally hidden scrollbars (`.base-ui-disable-scrollbar`, `.gds-sidenav-list`, `#ggpp-layer`) and suppressing scrollbars on the collapsed `52px` sidebar rail.
  - **`ConnectorIcons` (`standaloneRow` Default-On Setting & React 19-Safe `.ggpp-ci-row-break`)**: Add `standaloneRow` (`"Standalone connector icon row"`, `default: true`) and inject a reversible empty `<span class="ggpp-ci-row-break" data-ggpp-ci-row-break="1" data-ggpp-own="1" aria-hidden="true">` (`::before { content: "\A"; white-space: pre; }` under `html.ggpp-ci-standalone-row`, with `-0.26em` leading-space compensation under `white-space: pre-wrap`) right after the last leading connector chip/badge whenever prose follows on the same line (covering both single-`<p>` inline prompts like `@Webcodex @Ego(lite) MCP 观察结果:...` and coalesced 2+1 paragraphs), while preserving shrink-to-fit bubble width, skipping connector-only or already-broken paragraphs (zero double blank lines), keeping mid-sentence mentions inline, and staying completely invisible to `toMarkdown()`, `readableText()`, `RecentTopics`, and clipboard copy.
  - **`AutoConnectors` (Consistent Newline After Leading `@Connector` Header)**: Always emit `\n` between the coalesced leading `@Connector` header row and message body across `formatMessageWithConnectors()` and `bindLexicalConnectors()` (including `BetterQueue` sends and already-present leading `@Connector` prefixes) and verify paragraph/newline separation in `hasBodyAppended()`.

## 0.2.236

- **Multi-Connector Bubble Row Coalescing, Top-Aligned Chip Rebinding & Shared Tool-ID Alias Isolation (`AutoConnectors`, `ConnectorIcons`, `CustomInstructions`)**:
  - **`AutoConnectors` & `CustomInstructions` (Single-Row Leading `@Connector` Coalescing & Top-Aligned Lexical Chip Rebinding)**: Add boundary-safe `splitLeadingConnectorMentions()` (with CJK adjacency, `.domain` exclusion, and parenthesized name safety for connectors like `@Ego(lite) MCP`) so `formatMessageWithConnectors()` and `CustomInstructions.apply()` coalesce all prepended auto-connectors and manually entered leading `@Connector` mentions onto Line 1 instead of inserting `\n` after the auto-connector prefix and stranding the 3rd connector icon on Line 2; update `bindLexicalConnectors()` so prompts that already start with composer mention chips rebind `[...missing, ...leadingMentions]` in order at the top of the Lexical editor before user prose (and keep `.ggpp-ac-hover-preview` `width: max-content` so right-edge hover previews never shrink-wrap into 2-icon rows).
  - **`ConnectorIcons` (React 19-Safe Historical Bubble Row Coalescing, Compact Metric Alignment & Shared `toolId` Label Precedence)**: Add `coalesceSplitConnectorRowsIn()` / `clearCoalescedConnectorRowsIn()` using reversible `data-ggpp-ci-row="cont" | "join"` and `data-ggpp-ci-br-collapse="1"` attributes (without reparenting React 19 DOM nodes) so historical or manually newline-split multi-connector rows inside `[data-testid="user-prompt-content"]` and `.query-text` flow seamlessly on a single horizontal row up to the bubble `max-width`; unify `html.ggpp-ci-compact` inline margins and `-0.2em` baseline alignment between `.ggpp-ci-badge` and `.ggpp-ci-chip-enhanced`; and prioritize distinct human-readable chip labels over shared `toolAliases[toolId]` entries so multiple MCP connectors sharing a generic `data-mention-tool-name` never overwrite one another's icon or `@tooltip`.

## 0.2.235

- **RecentTopics Switcher Status Icons & Clean Previews, Hover 3-Dot Action Reveal, Fallback Thumbs-Down Bar, Persistent Multi-Toast Stack & Compact Sidebar Footer (`RecentTopics`, `ChatListStatus`, `ResponseModel`, `ResponseMenuCleaner`, `MessageStars`, `CompleteToast`, `ResponseNotification`, `Settings`, `Gemini Core`)**:
  - **`RecentTopics` & `Gemini Core` (Real Reply Status Graphics & Ligature-Free Previews)**: Replace the static palette-colored `.ggpp-rt-dot` circle on `Ctrl + \`` switcher cards with `.ggpp-rt-status` rendering the conversation's real reply state (`live` animated SVG spinner ring, `flag` high-contrast coral/red waiting-for-input flag SVG, `error` exclamation-circle SVG, `done` unread blue dot, and hidden on `idle`), updating cards live in-place while the switcher is open; strip leaked Material/Lumi icon ligatures (`keyboardarrowdown`, `expand_more`, `build`), thinking headers, and `.ggpp-response-timer` tokens (`3.9s`) in `readableText()`, `extractCleanMessagePreview()`, and `sanitizeTopicPreviewText()`, auto-healing previously saved `recentTopics:recent` preview strings on startup and open.
  - **`ChatListStatus` & `MessageStars` (Hover 3-Dot & Prompt Action Bar Reveal + Relay `getResolvedStatus` Service)**: Add CSS `:hover` / `:focus-within` / `[aria-expanded="true"]` reveal rules for sidebar `actions-menu-button` (`⋮`) across conversation rows and shared Neon Island Gem/Notebook/Project nav rows (solving missing 3-dot menus when rows mount, re-order, or virtualize under a stationary pointer where React `onMouseEnter` never fires), while guarding collapsed `52px` rail mode, `.ggpp-sb-check`-safe inline rename inputs, sibling `[aria-hidden="true"]` pin/badge overlap, and `[data-ggpp-cls-live="1"]` title substring collisions; reveal `[data-testid="user-turn-actions"]` on user-prompt hover/focus; and expose `chatListStatus.getResolvedStatus(id)` backed by React 19 `memoizedState` Relay hooks, O(1) Relay Store lookups for virtualized rows, and cached `seenFlags`.
  - **`ResponseModel` & `ResponseMenuCleaner` (Fallback `倒赞` Thumbs-Down & Optional Thumbs-Up Controls + Strict Negative Dislike Guards)**: Add native-styled `32×32` Luminous Symbols Thumbs Down (`.ggpp-fallback-dislike-btn`, always visible inline) and Thumbs Up (`.ggpp-fallback-like-btn`, dynamically coordinated with `ResponseMenuCleaner.likeAction`) controls with mutually-exclusive filled active state before `.ggpp-fallback-copy-btn` in `.ggpp-fallback-action-bar` when Gemini suppresses `<ChatResponseActionBar />` on settled Task/Subagent turns; harden `LIKE_BUTTON_SEL` and `isLikeButton()` with explicit negative guards against `thumb_down`, `bad_response`, `dislike`, `不喜欢`, `回应不好`, and `有待加強`.
  - **`CompleteToast`, `ResponseNotification` & `Settings` Sidebar Footer Compaction**: Enable persistent `CompleteToast` notifications by default (`keepUntilDismissed: true`) with non-evicting multi-chat `.ggpp-ct-stack` stacking (plus `"Dismiss all"` / `"全部关闭"` when `>= 2` cards stack, live `settings:completeToast` timer disarming, normalized `/app/<hexId>` navigation without `c_` prefixes, ligature-sanitized previews, and close-only-on-manual-`×`-or-route-jump semantics) alongside opt-in `ResponseNotification.requireInteraction`; reclaim `16px+` of dead vertical whitespace above the expanded Neon Island sidebar footer (`<nav>` `padding-bottom: 0`, `--lumi-scroll-scrim-size: 8px`, footer `padding: 2px 6px 6px`, and `36×36px` `.ggpp-sidenav-settings` matching native `settings-and-help-button`) while preserving collapsed `52px` rail stacking.

## 0.2.234

- **Neon Island Menu Geometry, Model Attribution, Sidenav & Tooltip Blind-Spot Sweep (`Menus`, `ResponseModel`, `MessageStars`, `BetterSidebar`, `StreamerMode`, `UI`, `SettingsMenuCleaner`, `Settings`)**:
  - **`Menus` & `NativeFlyout` (Exact `36–37px` Row Height, `20px` Leading SVG & Zero Double Icon Gap)**: Reduce `.ggpp-native-inner-row` from `min-height: 36px; gap: 12px` to `min-height: 20px; gap: 8px` (preserving `36px` on standalone `.ggpp-native-item.ggpp-native-inner-row`) and resize fallback leading SVGs from `18px` to `20px` so injected Neon Island Base UI rows (`GG++`, `Switch account`, `Export…`) match native `36–37px` row height and `8px` icon-to-label spacing instead of inflating to `52px`; zero out redundant `margin-inline-end: 12px` inside `#ggpp-layer .ggpp-native-flyout .ggpp-native-inner-row` (eliminating the `24px` double icon gap), add `8px` horizontal pill inset on Island flyout `.mat-mdc-menu-content:has(.ggpp-native-inner-row)`, honor `[data-highlighted]` inside flyout items, and cap oversized root-panel radii (`28px` → `20px`) on compact nested flyouts.
  - **`ResponseModel` (`Flash-Lite` Proto-Default `Standard` Suppression & Cross-Category Localized Thinking Fallback)**: Suppress Gemini's bogus proto-default `THINKING_LEVEL_STANDARD` (`1`) on non-thinking `MODE_CATEGORY_FLASH_LITE` (`Auto` / `3.5 Flash-Lite`) across GraphQL parsing, Neon Island Relay extraction, `resolveModelLabel()`, `recordModelCapture()`, and startup `localStorage` cache hydration (auto-healing previously cached `"3.5 Flash-Lite · Standard"` entries to `"3.5 Flash-Lite"`); add cross-category localized thinking-level fallback in `resolveRelayThinkingTitle()` when `resolvedModeCategory` is omitted on historical turns (rendering localized `"4 Hydrogen · 低"` instead of English `"4 Hydrogen · Standard"`).
  - **`MessageStars` (Sub-`100ms` Top-Bar Star Mount on SPA Navigation)**: Schedule bounded `24ms / 90ms / 200ms` header-anchor retries when `conversationMenuButton` mounts before route/layout geometry settles and add `60ms / 160ms` route ticks on `gemini:route`, eliminating the `600ms–900ms` top-bar Star button pop-in when switching conversations on Neon Island.
  - **`BetterSidebar`, `StreamerMode`, `UI` Native Tooltip & `SettingsMenuCleaner`**: Restore `BetterSidebar`'s `titleRowHover` folder `+` auto-hide (`opacity: 0` until hover) on current Neon Island `<bard-sidenav>` / `[data-test-id="side-nav"]`; exempt static action links (`/notebooks/create`, `/gems/create`, `/gems/view`, `/skills/create`, and `.ggpp-sb-plus`) from `StreamerMode`'s `gems` privacy blur while adding `[data-test-id="side-nav"]` / `bard-sidenav` notebook coverage; recognize `<bard-sidenav>` / `[data-test-id="side-nav"][data-collapsed="true"]` (`"right"` placement) and `[data-header-mode]` top-bar controls (`"below"` placement) in `resolvePreferredPlacement()`; add `"Messaging channels"` and `"消息渠道"` label matching to `SettingsMenuCleaner.hideChannels`; and guard `showIf(cfg ?? {})` against undefined config calls.

## 0.2.233

- **Neon Island Deep Runtime Blind-Spot Audit & Fixes (`Gemini Core`, `Menus`, `NoShareLink`, `BetterModeSelect`, `ExportChat`, `toMarkdown`, `BetterSidebar`, `ResponseMenuCleaner`, `MessageStars`)**:
  - **`Gemini Core` (`/app/download` & `SignOutOptions?continue=` Exclusion + Multi-Account Draft Purge)**: Exclude Gemini's top-bar `"Get app"` link (`/app/download?entry_point=top_bar_desktop_button`) and `#gb` Google Account avatar links (`accounts.google.com/SignOutOptions?...&continue=https://gemini.google.com/app/<id>`) from `SEL.conversationLink`, `extractConversationIdFromHref()`, `findSidebarRowForConversation()`, and `purgePersistedGeminiChatDraft()` (while adding `/u/<N>/` and `/gem/<slug>/<id>` route normalization to `purgePersistedGeminiChatDraft()`).
  - **`Menus` (Base UI `data-highlighted`, Native Luminous Symbols & Wrapper Escaping)**: Strip Base UI `data-highlighted`, `data-testid`, and `data-ve-uid` when cloning menu templates so injected items (such as `Export…` and `GG++`) do not stay stuck highlighted from item 0; toggle `data-highlighted` on hover with Base UI `[role="menu"]` hover CSS; explicitly load `"Luminous Symbols"` / `"Google Symbols"` in `measureLumiLigature()` and add `.ggpp-native-item mat-icon.lumi-symbols[fonticon]:empty::before` so native Lumi icons (`download`, `settings`, `chevron_right`, `check`) render on React 19 Neon Island without Angular Material CSS; escape single-child item wrappers on conversation menu `anchor` insertion; and normalize `c_` conversation IDs + `data-conversation-id` trigger attributes in `classifyMenuTrigger()`.
  - **`NoShareLink` (Frame-0 `jslog^="211965;"` CSS Hide)**: Add `[role='menu'] [role='menuitem'][jslog^='211965;']` to `NO_SHARE_LINK_CSS` and `isShareMenuItem()` so Neon Island's top-bar `"Share conversation"` (`share_1`) and sidebar `"Share"` (`share_2`) rows (which omit `data-test-id="share-button"`) hide synchronously at Frame 0 with zero flash.
  - **`BetterModeSelect` (`New` / `全新` Badge Position Invariance)**: Strip `MODEL_OPTION_BADGE_LINE_RE` (`New`, `全新`, `Beta`, etc.) across all line positions in `extractModelOptionMeta()` so leading or trailing `"New"` / `"全新"` pills are never misidentified as the model name in Chat or Task policy mode.
  - **`toMarkdown()` & `ExportChat` (Zero `.ggpp-*` Leakage, Deduplicated Images & Clean Thinking Steps)**: Skip `.ggpp-*` / `#ggpp-*` nodes, thinking containers, and action bars in `toMarkdown()`, sanitize multi-line Markdown table cells, deduplicate inline reply images in Markdown exports (`ExportChat`), and strip `[aria-hidden="true"]` icon ligatures and `.ggpp-*` timers from exported `[Thinking]` blocks.
  - **`BetterSidebar`, `ResponseMenuCleaner` & `MessageStars`**: Strip inherited `target` / `rel` / `data-ve-uid` attributes when cloning `/labs` into in-app shortcuts in `BetterSidebar.buildIslandMenuItem()`, add Base UI Frame-0 overflow-menu cloaking with guaranteed `data-ggpp-bs-ready="1"` reveal across all exit paths, guard bulk-delete `findDeleteMenuItem()` / `findConfirmButton()` against stale exiting Base UI portals, and unify all 5 dark-mode root selectors across `ResponseMenuCleaner` and `MessageStars`.

## 0.2.232

- **All-Plugin Copy, Toggle & Neon Island Menu Sweep (`BetterLinks`, `BetterComposer`, `ResponseMenuCleaner`, `SettingsMenuCleaner`, `StreamerMode`, `UsageDisplay`, `HideAgentEntry`, `ChatStateFavicons`, `ResponseModel`)**:
  - **`BetterLinks` & `BetterComposer`**: Hide legacy-only `linkifyDomains` (React-managed no-op) and `hideGlowShadow` (`chat-window`-only) toggles on Neon Island via `showIf`, decouple `BetterComposer`'s `hideBlueBackground` (`"Hide home ambient glow"`) so toggling it off actually restores Neon Island's ambient glow independently, and strip raw legacy CSS selector jargon (`.blur-bg`, `chat-window`, `lm-glow ::before/::after`) from user-facing descriptions.
  - **`ResponseMenuCleaner` & `SettingsMenuCleaner`**: Add `hideBranch` (`"Hide Create new branch"` / `data-testid="branch-button"`) and Neon Island `response-export-docs-item`, `response-export-gmail-item`, and `response-thinking-steps-item` test-ID matching plus Frame-0 Base UI/Floating UI pre-paint cloaking to `ResponseMenuCleaner`; update `SettingsMenuCleaner`'s `hideGems` (`"Hide Gems / Skills"`) and `hidePublicLinks` (`"Hide Shared / public links"`) to match both current and migrated labels.
  - **`StreamerMode`, `UsageDisplay` & Polish**: Expand `StreamerMode`'s `gems` toggle (`"Gem, Skill & Notebook names"`) to blur `/skill/`, `/skills/`, and `/notebooks/` links; localize `UsageDisplay`'s settings panel (`detectUsageUiLang()`) and collapse read-only developer diagnostics inside a `<details>` disclosure; polish `HideAgentEntry`, `ChatStateFavicons`, and `ResponseModel` option copy.

## 0.2.231

- **TaskThinking (Modernize & Rename `NeonTaskHigh` → `TaskThinking`, Full `Helium` / `Deep Think` Scope & Lossless Migration)**:
  - Rename `NeonTaskHigh` (`id: "neonTaskHigh"`) to **`TaskThinking`** (`id: "taskThinking"`) with a clear model-agnostic description, replacing the legacy `includeCarbon` boolean and internal `includeGraphqlTaskTransport` toggle with a structured `modelScope` selector (`Reasoning models (Neon & Carbon)`, `All Task models (Helium, Neon & Carbon)`, `Neon (Pro) only`) and human-readable `thinkingLevel` options including **`Deep Think`** (with automatic fallback to `High` on models that only expose `Low` / `Medium` / `High`).
  - Extend `codec.ts` and `taskThinkingSubmenu.ts` so `modelScope: "all"` upgrades `Helium 4.0` (`MODE_CATEGORY_FAST`) default/forced Task thinking effort alongside `Neon` (`MODE_CATEGORY_PRO`) and `Carbon` (`MODE_CATEGORY_ULTRA`), cache live Relay environments to avoid 320-node fiber walks on every network request, and self-heal Relay mode configs on model-picker `pointerdown` in case `ViewerStatus` refreshes mid-session.
  - Add lossless one-shot migration (`migrateNeonTaskHighToTaskThinking()` + GG++ Settings `favorites`/`pins`/`firstSeen` remapping) preserving existing users' enabled/disabled state, settings (`includeCarbon: false` → `modelScope: "pro_only"`), stars, pins, and seen timestamps, and refresh `ResponseModel` format option examples (`Carbon · High`).

## 0.2.230

- **ResponseModel & NeonTaskHigh (Eliminate `Carbon High · High` Redundant Thinking Labels & Auto-Heal Persisted Cache)**:
  - Add multi-locale thinking-suffix deduplication (`stripModelThinkingSuffix()`) across `resolveModelLabel()` (`name`, `used`, and `slug` formats, plus `showThinkingLevel: false`), `recordModelCapture()`, `extractPickerModelName()` (extracting primary `<bdi>[0]` and stripping `<bdi>[1]` / `aria-label` thinking suffixes), and `extractDomModelInfo()` (splitting `"Carbon · High"` / `"Used Carbon (High) model"` cleanly into `modelName` + `thinkingLevelLabel`).
  - Prevent inferred picker labels (`inferred: true`) from leaking into confirmed (`inferred: false`) records in `recordModelCapture()` when server GraphQL chunks carry `modelId` + `thinkingLevel` without `modelName`, and auto-heal previously persisted `"Carbon High"` entries in `localStorage["ggpp:responseModel:cache:v1"]` on startup hydration.
  - Sanitize `desktopWebPickerButtonPrimaryText` and `pickerButtonSecondaryText` in `taskThinkingSubmenu.ts` so primary model names carrying trailing thinking tokens never duplicate against `desktopWebPickerButtonSecondaryText` on the trigger button.
- **BetterModeSelect, BetterQueue, BetterMentions & Menus (Cross-Plugin Thinking Suffix & Submenu Hardening)**:
  - Normalize `stripThinkingLevelSuffix()` across `BetterModeSelect` (`isCurrent`, `models.pickByName`) and `BetterQueue` (`sanitizeQueues`, enqueue & drain model switching) so queued items with `"Carbon High"` match catalog `"Carbon"` cleanly.
  - Exclude `[role="menuitemradio"]`, `[data-test-id^="bard-mode-option-"]`, and `[data-ggpp-thinking-submenu="1"]` in `BetterMentions.isMentionPopup()` and `Menus.isExcludedMenuPanel()` so opening the Model Picker or Thinking Level submenu while `@` is present in the composer never triggers `@` mention enhancements or custom menu injection.

## 0.2.229

- **NeonTaskHigh (Restore Task-Mode Thinking Level Submenu, Manual Effort Selection & Carbon `MODE_CATEGORY_ULTRA` Support)**:
  - Lift Gemini Neon Island's Task-mode (`MODE_PICKER_HOST_REMY`) thinking-level restriction by unlocking `THINKING_LEVEL_MENU_DISPLAY_STYLE_EXPANDABLE` and localized `"思考程度"` / `"Thinking level"` `ClientThinkingLevelConfig` options (`Low`, `Medium`, `High`, and server-provided tiers such as `Deep Think`) directly in Relay `RecordSource` with all required `availableModels_status` fields (`routingVariantId`) and `$r:availableModels` resolver cache invalidation (`__resolverValueMayBeInvalid`), plus full snapshot rollback when toggled off.
  - Add seamless submenu coexistence (`overrideMode: "submenu"` default vs `"force"`): set configurable default Task thinking effort (`implicitThinkingLevel`, default `High`) for `Neon` (`MODE_CATEGORY_PRO`) and `Carbon` (`MODE_CATEGORY_ULTRA`, including opaque 16-hex `requestedModeId` descriptors) while respecting manual user selections (`Low`, `Medium`, `High`, `Deep Think`) from the submenu without clobbering them on the wire.
- **BetterModeSelect, Gemini Core, Cleaner & ResponseModel (Thinking Submenu & `<bdi>` Trigger Badge Compatibility)**:
  - Guard `BetterModeSelect` (`isThinkingLevelMenuOption`, `isThinkingLevelSubmenu`, `:not([data-ggpp-thinking-submenu="1"])` compact-menu CSS, and non-destructive `pins` resolution across Chat/Task hosts) so submenu radios (`Low` / `Medium` / `High`) are never learned as models or squashed, extract `<bdi>[0]` primary model names + strip thinking suffixes in `extractModelTriggerName()` so pinned chips stay highlighted when the trigger displays `<bdi>Carbon</bdi> <bdi>High</bdi>`, and exclude `[aria-haspopup="menu"]` submenu rows in `Cleaner.isLockedModelMenuItem()`.
  - Fix `ResponseModel` skipping localized Relay `thinkingLevelLabel` backfill when `thinkingLevel` was captured early without a localized label (`Carbon · Standard` vs `Carbon · Low` / `Carbon · High`), and invalidate `relayThinkingTitlesCache` on Relay thinking-config patch epochs with multi-option config precedence.

## 0.2.228

- **Gemini Core, CompactRightSidebar, Cleaner & Incognito (Fix Neon Island `[data-header-mode]` Overlay Header Scope & Post-Click Verification)**:
  - Fix `SEL.topBar` matching the `1200×1044` outer `[data-header-mode] > div` wrapper containing `[data-testid="chat-split-layout"]` (which previously caused `CompactRightSidebar` to attach a `subtree: true` `MutationObserver` to the entire transcript and composer); scope `SEL.topBar` strictly to the `48px` overlay header bar (`[data-header-mode] > div > div:has(+ :is([data-testid='chat-split-layout'], [data-test-id='chat-split-layout']))`).
  - Harden `Cleaner`'s `SAFE_CONTAINER_GUARD` so single-child wrapper collapse never matches `[data-testid="chat-split-layout"]`, `[data-header-mode]`, `user-query`, or `model-response`.
  - Allow `Incognito` to discover `[data-test-id="temp-chat-button"]` inside Neon Island's top-right `[data-header-mode]` overlay header on `/app`, guard `isActive()` against `"開啟臨時對話"` toggle action labels, and retry if an early pre-hydration click has not activated temporary chat yet.
- **UILanguageLock, AccountSwitcher, CustomSidebarIdentity & StreamerMode (First-Class `zh-TW` Lock & Migrated Top-Bar Avatar Merging)**:
  - Add `"zh-TW"` (`中文 (繁體 / zh-TW)`) to `UILanguageLock` alongside `"zh-CN"` and `"en"`, normalizing `zh-TW` / `zh-HK` / `zh-MO` / `zh-Hant` so Traditional Chinese sessions lock to `?hl=zh-TW` without being redirected to `zh-CN`, and add Traditional Chinese strings to the update notification UI (`patch-update-ui.mjs`).
  - Merge `name`/`email` (from sidenav `a[gem-open-account-menu]`) and `avatar` (`img.gbii` inside top-right `#gb` `a[href*="SignOutOptions"]`) across all `gemini.qa(...)` account links in `AccountSwitcher` when `sidenav-mavatar-migration-enabled` omits the sidenav `<img>`, support `?authuser=N` slot extraction, and preserve `?hl=`/query/hash on account switch.
  - Scope `CustomSidebarIdentity` and `StreamerMode` account-link styling away from `#gb` top-bar anchors so custom sidebar CSS does not distort the `32×32` Google bar avatar button.
- **End-to-End `c_<hex>` vs `<hex>` Conversation ID Normalization Across 18 Plugins**:
  - Normalize `c_`-prefixed Neon Island `data-conversation-id` values and `/app/<hex>` route IDs consistently across `sidebarSync` (`extractConversationIdFromHref`, `readSidebarConversations`, `reconcileCachedConversations`), `gemini` (`knownSidebarConvIds`, route & post-send ID checks), `BetterSidebar`, `RecentTopics` (preventing broken `/app/c_<hex>` URLs), `BetterQueue`, `AutoConnectors`, `CustomInstructions`, `ResponseTimer` (`finishTimer`, `pendingCompletedByConv`, route adoption), `MessageTimestamps` (`convBucket`, `response-left`/`elsewhere`/`end`, route adoption, and `[data-testid="user-query"|"model-response"]` CSS/anchors), `MessageStars`, `AutoRetry`, `ResponseNotification`, `CompleteToast`, `ResponseModel`, and `ChatStateFavicons`.
- **BetterQueue, BetterMentions, InputHistory, SubagentPill & Neon Island Bare `<span aria-hidden="true">` Ligature Hardening**:
  - Prevent `composerHasStagedAttachments()` / `composerHasAttachments()` from false-positiving on `+` / upload trigger buttons inside `*attachment*` containers, prevent `clearComposerAttachments()` from clicking unlabeled non-preview buttons, and recognize `中止` + bare `<span aria-hidden="true">stop</span>` ligatures in `isActionableSendButton()` & `stopPauseHelper`.
  - Strip bare `<span aria-hidden="true">` Luminous Symbol ligatures across `BetterMentions` (`isMissingIconSlot` placeholder ligature detection), `InputHistory` (`isMentionPopupOpen` Neon Island portals), `ResponseTimer` (`findThinkingAnchor` + `zh-TW` thinking labels), `HideAnswerNow`, `AutoDismissBreak`, `SubagentPill` (`zh-TW` `個子代理執行中` + `.ggpp-fallback-action-bar`), `BetterNavigator` (`liveSettings: true`), `ExportChat` + `gemini.readableText`, `ResponseMenuCleaner` (`.ggpp-fallback-action-bar` & font ligatures), `NoShareLink` (boundary-safe ligature stripping), `SettingsMenuCleaner`, `CustomGreeting` (`對話`/`任務` toggle `jslog` `370079`/`370080`), `NoStarters`, `HideAgentEntry`, `ChatListStatus`, `ChatBar`, `Starry` (native Gemini dark-mode detection), `Oneko`, `Themes`, `UsageDisplay`, and `scripts/*`.

## 0.2.227

- **BetterQuotes (Fix Neon Island `[data-testid="user-submitted-quote"]` Click-to-Jump & Short / CJK Passage Matching)**:
  - Add `extractQuotePassageText()` stripping `[aria-hidden="true"]` icon ligature spans (such as `<span aria-hidden="true">reply</span>` inside `[data-testid="user-submitted-quote"]`), fixing `line.textContent` prepending `"reply"` (`"replyConfirmed"`, `"replyThere"`) and breaking 100% of click-to-jump navigation on Neon Island quoted replies.
  - Add `findBestQuotedPassageMatch()` supporting `2..5` character quoted passages alongside `6+` character fuzzy prefix matching so short English quotes (`"There"`, `"yes"`) and 2–5 character CJK quotes (`"確定無誤"`, `"好的"`) jump and highlight reliably, and include `[data-testid="user-query"]` in quote selectors.
- **WiderChat (Fix Neon Island `85%` User-Bubble Wrapper Cap, `liveSettings` & Ancestor Stop Guard)**:
  - Widen Neon Island's intermediate `max-width: 85%` StyleX wrapper (`div:has(> [data-testid="user-prompt-bubble"])`) when `fullUserBubble` is enabled so user bubbles actually expand beyond `85%`, include `[data-testid="model-response"]` and `[data-testid="user-query"]`, stop `widen()` before `document.body` / `document.documentElement`, and enable `liveSettings: true` (`settings:widerChat`) for instant live width resizing.
- **NoSidebarIdentity, CustomSidebarIdentity, StreamerMode & AccountSwitcher (Localized Neon Island & Top-Bar Avatar Parity)**:
  - Expand `ACCOUNT` and `ACCOUNT_EMAIL_LINK_SEL` beyond English-only `a[aria-label^="Google Account"]` to cover `Google 帳戶` / `Google 账号`, `[data-test-id="side-nav"]`, `a[gem-open-account-menu]`, and top-bar `a[href*="SignOutOptions"][aria-label]` (when `enable-mweb-header-mavatar` / `sidenav-mavatar-migration-enabled` is active), scrubbing both ASCII `(...)` and full-width `（...）` email suffixes across all account anchors and restoring `dataset.ggppLabel` on cleanup.
  - Support `[data-test-id="side-nav"][data-collapsed="true"]` and `bard-sidenav[data-ggpp-sidenav-collapsed="1"]` in `CustomSidebarIdentity` and `syncSidenavCollapsed()`, and cover `[data-test-id="side-nav"]` / `bard-sidenav` / `SignOutOptions` avatars in `StreamerMode` and `AccountSwitcher`.
- **NoShareLink, ResponseMenuCleaner, Menus, ExportChat, BetterSidebar & RecentTopics (Neon Island Icons, `c_` ID Normalization & `zh-TW` Parity)**:
  - Add `"share_1"` (used by Neon Island's top-right conversation actions menu `share_1分享對話` where `data-test-id` is omitted) to `NoShareLink` and `ResponseMenuCleaner`.
  - Expand `ResponseMenuCleaner` reject signals with `zh-TW` conversation actions (`釘選` / `取消釘選`, `重新命名`, `標示為未讀`, `下載 PDF`) and Settings items (`個人化智慧服務`, `Gemini 記錄`, `你的公開連結`, `訊息管道`) so localized menus containing `匯出至文件` are never misclassified as response menus.
  - Normalize `data-conversation-id="c_<hex>"` fallbacks and `sameConversationId()` across `menus.classifyMenuTrigger()`, `ExportChat`, `BetterSidebar` (`近期對話` / `近期对话` bulk-select toolbar header & `[data-test-id="side-nav"]` fallback), `sidebarSync`, and `RecentTopics` (`新對話` / `新的對話` / `近期對話` `BAD_TITLES`).
- **ThinkingPanel, Gemini Core, Cleaner, NoStarters, BetterLinks, SkillBlocker, MessageStars & ResponseTimer (Neon Island Selector & `liveSettings` Sweep)**:
  - Scope `ThinkingPanel` CSS to historical Neon Island turns (`article > div > div[id]`, `[data-turn-id]`, `[data-testid="model-response"]`).
  - Expand `SEL.topBar` for desktop Neon Island `[data-header-mode]`, `gemini.title()` for `[data-status="active"]` conversation rows, `looksLikeCanvasCloseControl()` for `關閉`, `[data-header-mode]` wrapper collapsing + `liveSettings: true` in `Cleaner` and `BetterLinks`, `[data-testid="user-query"]` / `[data-testid="model-response"]` / `[data-chat-container]` coverage across `NoStarters`, `SkillBlocker`, `MessageStars`, `ResponseTimer`, and `immersiveTimestampHideCss()`, and fix invalid `"Chat"` / `"Tools"` plugin category tags on `ThinkingPanel`, `ResponseTimer`, and `AutoConnectConnector` so they appear under `Messages` / `Chats` in GG++ Settings.

## 0.2.226

- **BetterModeSelect & Cleaner (Neon Island Locked Upsell Filtering & Task-Mode Reversed Model Name Parsing)**:
  - Filter out Neon Island upgrade-gated model options (`bard-mode-option-upsell_*`, `aria-haspopup="dialog"`, `Locked. Upgrade to unlock` descriptions, and `lock` icon ligatures) in `isOptionLocked()` so pinned chips and `Ctrl+M` never trigger Google One subscription modals, and add direct self-attribute CSS (`[data-test-id^="bard-mode-option-"][data-test-id*="upsell" i]`) to `Cleaner` for 0ms paint-time hiding.
  - Add `extractModelOptionMeta()` supporting Neon Island Task-mode policy options (`bard-mode-option-policy-mode:*`, where tier description and `New` / `全新` badge precede the trailing model name such as `氦` / `Helium`) alongside Chat-mode options (`Auto` / `自動` on line 0), fixing pinned chip labels and active-chip `aria-pressed="true"` highlighting in Task mode.
- **SettingsMenuCleaner (Locale-Agnostic `data-test-id` Matching, `zh-TW` Labels, `Open agent on start`, FOUC Pre-Hide & Trailing `>` / `↗` Overlap Fix)**:
  - Add `hideOpenAgentOnStart` (`open-agent-on-start-toggle`), add `testIdPattern` across all 20 built-in Settings items (`desktop-usage-metrics-button`, `personal-intelligence-button`, `desktop-channels-settings-button`, `import-hub-settings-button`, `toggle-shared-links-button`, `send-feedback-button`, `desktop-bard-activity-control`, etc.), and expand `zh-TW` label & signal regexes (`個人化智慧服務`, `訊息管道`, `將個人化記憶匯入 Gemini`, `你的公開連結`, `提供意見`, `Gemini 記錄`).
  - Detect Neon Island `keyboard_arrow_right` / `arrow_outward` ligatures in `rowHasTrailingIndicator()` so `.ggpp-smc-hide-btn` sits at `right: 34px` without overlapping `>` or `↗`, and include Neon Island `desktop-theme-menu-button` / `desktop-bard-activity-control` in FOUC pre-hide CSS.
- **NoShareLink, Incognito & Cleaner (Fix `body.ggpp-*` Ancestor False-Positive Disabling All 3 Plugins When `BetterModeSelect` Is Active)**:
  - Fix `isGgppOwned()` in `NoShareLink`, `Incognito`, and `Cleaner` where `el.closest("[class*='ggpp-']")` matched `BetterModeSelect`'s `<body class="ggpp-ms-no-chevron ggpp-ms-compact-menu">` (or `html.ggpp-*` / `ggpp-rmc-*` / `ggpp-smc-*` state classes on native menus), causing `isGgppOwned()` to return `true` for every native element on the page and completely bypassing `NoShareLink` (`markShareMenuItems`), `Incognito` (`findTempChatButton`), and `Cleaner` (`markIslandPromoGreetings` / `markLockedModels`). Also attach `NoShareLink`'s `MutationObserver` to `document.body ?? document.documentElement ?? document` so early `document-start` startup never drops menu observation.
- **NoShareLink, ResponseMenuCleaner, ChatListStatus, Incognito, ChatBar & Gemini Core (Neon Island Icons & `zh-TW` Localization Sweep)**:
  - Support Neon Island's `"share_2"` Luminous Symbol icon and `.lumi-symbols` across `NoShareLink` and `ResponseMenuCleaner`.
  - Expand `ChatListStatus` pin, row-menu, unread-dot, and `<bard-sidenav>` selectors for `zh-TW` (`釘選` / `取消釘選` / `已釘選`, `更多動作選項`, `未讀`, `[data-testid="actions-menu-button"]`).
  - Expand `SEL.sidenavToggle` (`side-nav-sparkle-button`, `開啟側欄` / `關閉側欄`), `SEL.mic` & `placeComposerChatBar` (`語音輸入` / `语音输入` / `mic` icon), `Incognito` (`gemini_chat_temp` ligature, `.lumi-symbols`, `bard-sidenav`), and `INTERRUPT` / `ERROR_TEXT` Traditional Chinese regexes (`你已讓系統停止`, `出了點問題`, `發生錯誤`, `我遇到錯誤`, etc., enabling `AutoRetry` and error/interrupted status indicators in `zh-TW` / `zh-HK`).

## 0.2.225

- **Gemini Core, ResponseModel, BetterQueue, CompleteToast & ResponseNotification (Fix Idle Composer Typing Falsely Triggering `isGenerating() === true` After `_s === false` / Turn-Sibling Replies)**:
  - Add `responseHasFinalChrome()` (`generationState.ts`) recognizing descendant, non-`[data-ggpp-own]` turn-sibling, and single-response turn-wrapper native action bars, and gate `hasLiveSteerOrPendingContinuation()` so settled/failed/cancelled Neon Island turns (`data-turn-status="settled" | "failed" | "cancelled"`) only treat explicit `Steer` controls (`steer` / `引导` / `引導`) as live continuation—never ordinary `Send` / `Submit` (`傳送訊息` / `发送`) buttons enabled by typing in the idle composer (preventing `.ggpp-fallback-action-bar` teardown, `BetterQueue` `Enter` hijacking, and spurious `ChatListStatus` / `ChatStateFavicons` spinners).
  - Preserve already-mounted `.ggpp-fallback-action-bar` on explicitly `data-turn-status="settled"` turns even when a subsequent generation starts before the next turn's DOM node mounts, mount `.ggpp-fallback-action-bar` immediately via `gemini.watch` unmount cleanup when Gemini hides a turn-sibling native action bar (`hideResponseActionBar: true`) during steering, and support settled media/Canvas-only replies without rendering an empty Copy button.
- **Locale-Agnostic Neon Island Turn Selectors & Cross-Turn Menu Isolation (`Gemini Core`, `Menus`, `ResponseModel`, `ResponseMenuCleaner`, `EditMentions`, `CompactRightSidebar`)**:
  - Expand `SEL.conversationTurn`, `gemini.responseId()`, `EditMentions` edit-host detection, and `CompactRightSidebar` transcript exclusion selectors beyond English-only `article[aria-label="Conversation"]` (`article > div > div[id]` and `article:has([data-test-id="user-query"], [data-test-id="model-response"])`), fixing historical Turn `1..N-1` prompt starring (`MessageStars`), `@mention` editing (`EditMentions`), and turn lookups in non-English locales (e.g. `zh-TW` `<article aria-label="對話">`, `zh-CN`, `ja`, etc.).
  - Remove bare `article` from `.closest(...)` in `menus.classifyMenuTrigger()`, `responseModel.responseIdOfElement()`, and `responseModel.extractDomModelInfo()`, and walk `previousElementSibling` + single-response turn wrappers in `ResponseMenuCleaner` (`resolveResponseOwnerForBar` & `findActionBarForOwner`) so Turn #1's model/ID never bleeds into Turn #N's `(…)` overflow menu.
- **Markdown Copy & Export, `ResponseMenuCleaner` Localization & `CollapseConnectors`**:
  - Fix `toMarkdown()` (`src/lib/markdown.ts`, shared by `.ggpp-fallback-action-bar` Copy and `ExportChat`) to skip Neon Island `[data-suppress-highlight-to-ask]` / `.code-block-decoration` header chrome while reading code language tags, and natively deduplicate `.math-block` / `[data-math]` / `.katex-display` / `.katex` into clean `$$...$$` and `$...$` LaTeX.
  - Add Traditional Chinese (`zh-TW` / `zh-HK`) moved-Like labels (`讚` / `已讚`) and fallback Copy tooltips (`複製回覆` / `已複製`), add a built-in `Hide Show response details` (`查看回覆詳細資料`, `route` icon) rule to `ResponseMenuCleaner`, and respect `starAction === "hide"` on `.ggpp-fallback-action-bar` while keeping Star visible inline when `starAction === "menu"` (since fallback bars have no `⋯` menu).
  - Fix `CollapseConnectors` click handler passing `MouseEvent` instead of `ev.target` to `eventElement()` when clicking text nodes inside `/customize/connectors` section headers.

## 0.2.224

- **ResponseModel, MessageStars, ResponseMenuCleaner & Gemini Core (Thorough Fix for Reply Action Bar Missing on Settled Replies)**:
  - Render a native-styled sibling fallback action bar (`.ggpp-fallback-action-bar[data-ggpp-own="1"]`, placed immediately after settled `<section data-test-id="model-response" data-turn-status="settled">` outside React 19's `<section>` fiber tree) whenever Gemini Neon Island omits mounting `<ChatResponseActionBar />` (`[data-testid="chat-response-action-bar"]`) due to latched `suppressCompleteForSubagents` (`gs`, e.g. after interrupted/compacted subagent turns), `hideResponseActionBar` (`de` during active/stuck steering turns), or Remy elicitation gates (`ea`).
  - Include a `32×32` Luminous Symbols Copy button (`content_copy` -> `check`) with clean Markdown + deduplicated KaTeX reply extraction, automatically host `MessageStars` (`Star`) and `ResponseModel` (`Model · Thinking Level`) in `[Copy] -> [Star] -> [Model · Effort]` order without disturbing `generationState.ts` (`SEL.responseActions`), and seamlessly transfer controls and self-remove the instant Gemini mounts a native action bar.
  - Fix `Uncaught ReferenceError: conversationId is not defined` in `scheduleBlurWhenComposerClears()` (`sites/gemini/plugins/gemini/index.ts`) on every native `Enter` / `Send` dispatch by reading `parseRoute().conversationId`, and guard early `document-start` `MutationObserver.observe(document.documentElement ?? document)` / `document.documentElement` access across `gemini`, `ui`, `chatStateFavicons`, `skillBlocker`, `autoConnectConnector`, and `connectorIcons` so pre-`<html>` injection never throws `parameter 1 is not of type 'Node'` and blocks dependent action-bar plugins.
  - Stabilize 1-native-button Island action bar host selection (`countNativeActionControls >= 1` excluding GG++ buttons so injecting `.ggpp-star-btn` never flips hosts), broaden `MessageStars` action-bar watching to cover turn-wrapper siblings and `.ggpp-fallback-action-bar`, expand `ResponseMenuCleaner` `barMo` and `:only-child` CSS guards, and parse only the current streaming chunk `text` in `netHook.ts` mid-stream model attribution checks.

## 0.2.223

- **NeonTaskHigh (Fix Live Neon Island GraphQL Task Effort Upgrade `Neon · Low` -> `Neon · High`)**:
  - Support Gemini Neon Island's active GraphQL Task transports (`/v1/executeGraphqlStream` multiplexed Bidi WebChannel `initialRequest.sessionStart.bard.requestTemplate` + `start.variablesJson`, `executeSubscription`, `ExecuteGraphqlHttp`, and `window["__bbxboq-bard-web"]` `googleApiBridge` / `webChannelBridge`), including `Uint8Array` / `ArrayBuffer` request bodies alongside legacy `ProcessSession` and `StreamGraphqlConversation`.
  - Match Neon via `MODE_CATEGORY_PRO` (`3`) or `797f3d0293f288ad` instead of `MODE_CATEGORY_ULTRA` (`8` = Carbon), parse `x-goog-ext-525001261-bin` `field 5` (`modeId`) and `field 15` (`modeCategory`), and never modify `x-goog-ext-525001261-bin` on shared GraphQL endpoints unless confirmed Task mode (`FEATURE_MODE_REMY`) on a primary user turn (skipping Chat mode, Carbon/Helium/Auto, and `RECONNECT_TO_EXISTING_TURN` / `resumeToken` / `resumeTurn` / `mutatingOpResponse` continuations).
- **ResponseModel, MessageStars & ResponseMenuCleaner (Fix Reply Action Bar Intermittently Missing After `v0.2.222`)**:
  - Eliminate the `v0.2.222` cache-miss loop where settled replies without a `thinkingLevel` (`THINKING_LEVEL_UNSPECIFIED`, Helium, Auto, or pre-`v0.2.222` cached turns) repeatedly walked 400 React fibers and scanned all Relay `RecordSource` records on every `syncOne`, `net:models`, and `ResponseMenuCleaner` `barMo` callback; resolve model metadata in a single pass per `syncOne`, watch `responseActions` directly (including turn-wrapper sibling bars), filter self-mutations, and use Xray-safe indexed array reads for `thinkingLevelConfigs.__refs` in Firefox/Zen.
  - Broaden `[data-testid="chat-response-action-bar"]` visibility CSS in `ResponseModel` and `MessageStars` with `pointer-events: auto !important` (overriding Neon Island's non-hovered `yu.hidden` `opacity: 0; pointer-events: none` even outside `[data-test-id="model-response"]`) and guard `ResponseMenuCleaner`'s `:only-child` wrapper hide rule so it never hides the primary action row container.

## 0.2.222

- **ResponseModel (Show Per-Reply Thinking Level)**:
  - Parse `thinkingLevel` from Gemini Neon Island GraphQL responses and Relay `RecordSource` (`assistant_lamda_ClientSavedGenerateResponse.thinkingLevel`), resolving localized model-specific labels via `assistant_lamda_ClientGeminiModePolicy` / `assistant_lamda_ClientThinkingLevelConfig` with clean fallbacks (`Standard`, `Low`, `Medium`, `High`, `Deep Think`).
  - Persist `thinkingLevel` and `thinkingLevelLabel` in `ggpp:responseModel:cache:v1` (backward-compatible with existing cached entries) and backfill missing thinking levels from Relay on cached turns.
  - Add a `Show thinking level` setting (enabled by default) appending `· <level>` on inline pills and `(<level>)` on tooltips and More `(…)` menu items.
- **ChatListStatus (Fix Stale Live Spinner Overlapping Native Unread Blue Dot)**:
  - Reconcile background rows stuck in `live` whenever Gemini renders a native unread/completed blue dot without a native spinner, or whenever Relay reports `idle` (removing the `relayTrackedLive`-only gate that left non-Relay `live` states latched).
  - Scope `isPending` fiber inspection to the row's own conversation fiber instead of inheriting unrelated ancestor `isPending` props, and pass element bounds to `isSolidDotStyle()` in `isStaticFlagOrDotElement()`.

## 0.2.221

- **Native Motion, Icon & Theme Parity Sweep**:
  - `ChatListStatus`: Match Gemini Neon Island native `size="xs"` spinner glyph variation (`"opsz" 16, "wght" 330` instead of `size="s"` `"opsz" 20, "wght" 320`).
  - `ChatStateFavicons`: Align rotating favicon cadence to `~1.5s` per revolution (`45°` every `188ms` = `1504ms`, preserving the 8-frame PNG cache instead of `200ms` = `1.6s`), and pause rotation under `prefers-reduced-motion: reduce`.
  - `MessageStars`: Fix Neon Island header star CSS cascade where `.ggpp-stars-wrap.ggpp-has .ggpp-star-glyph` (`opsz 20, wght 320`) overrode the `:where(...)` 24px `opsz 24, wght 300` rule; add smooth hover/fade transitions with `prefers-reduced-motion` guard.
  - `EditMentions`: Fix `.ggpp-em-icon-adaptive` dark-mode filter (`invert(1) hue-rotate(180deg)` instead of `invert(1) brightness(1.15)`) so colored adaptive connector icons preserve hue.
  - `AutoConnectors` & `ChatBar`: Align `.ggpp-ac-hover-preview` animation with native Lumi tooltip (`scale(0.94 -> 1)`, `0.08s cubic-bezier(0, 0, 0.2, 1)`), use `var(--ggpp-accent, #0b57d0)` for `.ggpp-chatbar-btn:focus-visible`, and add full Neon Island dark-mode selectors (`html.dark-theme`, `html[data-color-scheme="dark"]`, `[data-root-style="dark"]`).
  - `SubagentPill`, `MessageTimestamps` & `BetterNavigator`: Chain dark/light-safe fallbacks (`var(--ggpp-accent)`, `var(--ggpp-fg-2)`) and align starred navigator tick color to `#ff7a17`.
  - Add `@media (prefers-reduced-motion: reduce)` guards across `ui.css`, `BetterMentions`, `CollapseConnectors`, `RecentTopics`, `InputHistory`, `UsageDisplay`, `AutoConnectors`, and `MessageStars`.

## 0.2.220

- **ChatListStatus (Match Native Sidebar Spinner Rotation Speed)**:
  - Change `.ggpp-cls[data-s="live"] .ggpp-cls-icon` rotation duration from `1s` to `1.5s` (`animation: ggpp-cls-spin 1.5s linear infinite`) so the active chat's live spinner matches Gemini's native Neon Island sidebar `in-progress` spinner (`speed="slow"`, `--xncek1j: 1.5s`, linear infinite).

## 0.2.219

- **NeonTaskHigh (New Plugin — Upgrade Task-Mode Neon Thinking Effort from Low to High)**:
  - Port `Gemini Task Neon High Effort Hook` into GG++ as the `NeonTaskHigh` plugin (`startAt: "Init"` at `document-start`, enabled by default, live toggleable without reload, Firefox `exportFunction` & `WeakMap` Xray-safe, Zone.js-safe synchronous `fetch` + `XMLHttpRequest` transport hooks).
  - Rewrite `ProcessSession` `x-goog-ext-525001261-bin` metadata (`field 16 = 2`, skipping non-Neon model IDs when `field 1 !== 797f3d0293f288ad`) and WebChannel Protobuf bodies (`path [1,8,5,1]` `field 81 = 2` strictly on Task `feature_mode` `40 | 41 | 58`, skipping Chat mode and `field 60` attach/resume subagent packets), plus optional support for Neon Island's `StreamGraphqlConversation` Task WebChannel (`FEATURE_MODE_REMY` + Neon `THINKING_LEVEL_EXTENDED`).

## 0.2.218

- **CollapseConnectors (New Plugin — Auto-Collapse `Installed` & `All` Groups on Connectors Page)**:
  - Automatically collapse the `Installed (N)` (`ACTIVE`) and `All (N)` (`ALL`) connector sections on `/customize/connectors` while keeping `Custom MCP` (`CUSTOM_APPS`) immediately visible at the top, with zero extra React fiber child nodes (`::after` animated disclosure chevron, keyboard & mouse click-to-toggle headers, per-group settings, automatic temporary expansion while typing in `Search`, and strict isolation from `Discover` and `Skills`).

## 0.2.217

- **ResponseModel, ChatListStatus & MessageTimestamps (Deep Neon Island Fiber Relay Environment Resolution & Ancestor WeakMap Cache)**:
  - Traverse full Neon Island React fiber depth (up to 400 ancestors with `WeakMap` ancestor memoization) and resolve Relay environments from `queryRef.environment`, `initialQueryRef.environment`, `environment`, `relayEnvironment`, and `value.environment` (`d = 46..306` in production Neon Island bundles), plus direct `turnRef.response.__id` and `value.timestampMs` lookup so per-reply model pills and timestamps hydrate reliably on all SSR/GraphQL conversations.

## 0.2.216

- **ResponseModel & NetHook (Neon Island GraphQL / Relay Per-Reply Model Attribution & Persistent Cache)**:
  - Extend `netHook.ts` to capture Neon Island GraphQL query and streaming endpoints (`/_/BardChatUi/graphql/.../executeQuery`, `ExecuteGraphqlHttp`, `/v1/executeGraphqlStream`), raise stream capture limit to 8 MB with incremental mid-stream and error-path parsing, and extract bare-hex GraphQL conversation IDs (`conversationId`, `oxygen_turn:<cid>:<rid>`) alongside legacy `c_<hex>`.
  - Add `parseGraphqlModelsPayload()` and multi-alias ID resolution (`r_<hex>`, `rc_<hex>`, `oxygen_turn:<cid>:<hex>`, `grf1.<base64>`) in `parseModelInfo.ts`, plus a bounded persistent `localStorage` LRU cache (`ggpp:responseModel:cache:v1`, 600 confirmed replies / 96 catalog modes).
  - Add `extractIslandRelayModelInfo()` in `responseModel/index.ts` reading Neon Island React fibers and Relay `RecordSource` (`assistant_lamda_ClientSavedGenerateResponse.modelAttributionName`, `responseBardModeId`, `assistant_lamda_ClientBardModeConfig` catalog, and `turn.thinking.modelName`), hydrating SSR/preloaded/cached historical turns without needing legacy `batchexecute` RPCs and upgrading inferred picker badges automatically.
- **ChatListStatus & Gemini Adapter (Live Generating Spinner Override Over Stale Red Flags & Instant Sync)**:
  - Exempt `s === "live"` from static flag/dot/goal-badge suppression (`hide = rowHasNativeGeneratingSpinner(row)` while generating) and suppress stale native `needs-input` red flags (`outlined_flag` / `#ef4444` SVG) and unread dots via `[data-ggpp-cls-live="1"]` / `[data-ggpp-cls-stale-flag="1"]` while active MCP/tool turns are running.
  - Subscribe `ChatListStatus` directly to `gemini:generating` and `gemini:send`, attach a scoped `MutationObserver` on `gemini.SEL.sidenav`, sync background `clientIsPending` / `CLIENT_CONVERSATION_STATE_RUNNING` from Neon Island Relay fibers, and remove the overbroad trailing-box geometry fallback in `rowHasNativeFlag()`.
  - Broaden `SEL.stop` (`[data-testid='stop-button']`, `[icon='stop']`, `[fonticon='stop']`) and `SEL.conversationLink` / `findSidebarRowForConversation()` (`[data-conversation-id]`, `/chat/`).
- **MessageTimestamps, BetterQueue & ResponseTimer (Cross-Plugin GraphQL / Multi-Step Tool Turn Sweep)**:
  - Add Neon Island React fiber / Relay `turnRef.timestamp` (`extractIslandFiberTurnTimestamp()`) and `turnIdOverride` / `requestId` fallback in `MessageTimestamps` so historical and cross-device conversations display accurate server turn timestamps.
  - Upgrade `BetterQueue` auto-drain and send checks from DOM-only `replying()` to `isReplyingNow()` so queued items never fire prematurely across multi-step MCP/tool turns or active background reply streams.
  - Normalize `c_` vs bare-hex conversation IDs in `ResponseTimer` (`bucketOf`, `findSidebarRow`, `gemini:response-elsewhere`) and debounce `gemini:generating(false)` teardown on multi-second / visibly-active turns so inter-step MCP/tool pauses never reset elapsed time.

## 0.2.215

- **RecentTopics / Chat Switcher (Remove Redundant Top Decorative Bars)**:
  - Remove `.ggpp-rt-shell::before` and `.ggpp-rt-thumb::before` top decorative strips while keeping the clean Google/Gemini four-color (Blue, Red, Yellow, Green) card borders, active glow, thumbnail tints, and status dots.
- **ConnectorIcons & CustomGreeting (MCP & Tool Permission Confirmation Card Header Icons)**:
  - Render resolved 18px connector icons (`.ggpp-ci-card-icon`) immediately to the left of the connector title (`Mini Rdc`, `Webcodex`, `Ego(lite) MCP`, etc.) on Gemini MCP/tool permission confirmation cards across zh-CN, zh-TW, and English (including Neon Island `vega-consent-bubble` and structural tool-consent cards), with dark-mode-scoped adaptive icon inversion, live refresh on theme/custom-icon changes, and isolation from `CustomGreeting` zero-state heading replacement.
- **BetterMentions & Runtime (Bottom Hidden-Summary Bar, Hiding `"Type to search for more"` & Live Settings Proxy)**:
  - Mount `.ggpp-bm-revealed-group` and `.ggpp-bm-hidden-bar` at the bottom of Neon Island's `#at-mentions-v2-panel` (`flex-direction: column` outside the inner `ScrollArea`) so `x hidden` always sits below `Type to search for more` rather than at the top of the popup, collapsing empty menu/scroll wrappers cleanly while delegating open-state checks to `#at-mentions-v2-panel`.
  - Add `"Type to search for more"` hiding support via both an inline hover hide button on the search-hint row and the `hideSearchHint` plugin setting, integrated with the hidden summary bar (`Search hint hidden`), `Show` revealed-items list, and `Restore all`, and resolve live `U.plugins[id].settings.store` dynamically in `createGgContext`.
- **BetterQueue (Preserve & Restore Native Gemini Quotes Instead of `> ...` Markdown)**:
  - Capture structured native quote metadata (`quotedText`, `requestId`, `conversationId`, `prefixContext`, `suffixContext`) from Neon Island's React composer / `composer-quote-banner` on enqueue and re-stage genuine native quotes via `quoteIntoComposer` / `stageReplyQuote` before sending queued items (preserving native `[data-testid="user-submitted-quote"]` bubbles, quote-only items, and rollback cleanup, keeping `> ...` Markdown strictly as last-resort fallback when native quote staging is unavailable).
- **ResponseMenuCleaner & Menus (Auto-Hide Empty `⋯` More Button)**:
  - Automatically hide the response action bar's `⋯` (`More`) button (`.ggpp-rmc-empty-trigger`) whenever zero visible menu items remain (proactively evaluated via Neon Island's `response-more-menu` React fiber `items`, `noShareLink` state, moved Like/Star actions, and `menus.hasVisibleItems("message")`, plus post-eval DOM confirmation on legacy Angular), re-showing immediately when settings or menu items change.
- **UsageDisplay (Material 3 Hover Card & Separated Action Footer)**:
  - Redesign the composer usage ring hover tooltip into an adaptive Material 3 card (`.ggpp-ud-hover-card` in `#ggpp-layer`) with header + `Today +N%` pill badge, aligned `tabular-nums` percentages and slim progress bars for 5-hour & weekly limits, immediate hide on click, and a clean hairline-separated footer hint (`点击查看详情并刷新` / `Click for details & refresh`).

## 0.2.214

- **RecentTopics / Chat Switcher (Google / Gemini Four-Color Red, Yellow, Blue, Green Theme)**:
  - Upgrade `GOOGLE_TOPIC_PALETTE` to vivid Google/Gemini Blue (`#4285f4`), Red (`#ea4335`), Yellow (`#fbbc04`), and Green (`#34a853`) tonal families with crisp high-contrast light/dark accents, tinted card borders/surfaces, per-thumbnail top color accents, and a signature 4-color top bar on `.ggpp-rt-shell`.
  - Add `assignBalancedTopicTones()` so every 4-card cycle in the Chat Switcher guarantees full 4-color (Blue, Red, Yellow, Green) representation without random hash collisions collapsing multiple cards onto a single color.
- **AutoConnectors & ChatBar (Drag-and-Drop Sorting & Hover Icon Preview)**:
  - Support smooth pointer drag-and-drop reordering (`.ggpp-ac-drag-handle` + drop indicators + scrollable list auto-scroll + modal close cleanup) in the per-chat AutoConnectors modal, persisting both custom row order and per-chat `@connector` injection order.
  - Render a floating connector icon preview popover (`.ggpp-ac-hover-preview`) above the composer `🔌 N` button on hover/focus whenever connectors are selected for the current chat, displaying resolved connector icons in exact send order (with dark-mode-scoped adaptive icon inversion and live pause/resume badge updates).

## 0.2.213

- **Gemini Adapter, AutoConnectors, CustomInstructions, BetterQueue & InputHistory (Fix Send-Button Image Retention, 2-Line Composer Collapse & Draft Resurrection on Chat Switch)**:
  - Block Neon Island's `onSendPointerDown` speculative text-only pre-send (`pointerdown` / `mousedown` capture) whenever `AutoConnectors`, `CustomInstructions`, or `BetterQueue` will intercept `click` on `[data-test-id="send-button"]` — preventing premature stream dispatch that skipped `<form onSubmit>` -> `resetAfterSend()` and left uploaded images, 2-line expanded pill state, and persisted drafts behind.
  - Synchronize Neon Island's React composer controller (`clearDraftText()` + `collapsePill()`) and purge stale `gemini_chat_drafts_*` entries in `localStorage` once the composer empties post-send (after `ed.blur()` and upon `teardownSilentComposerDom` unlock), while strictly skipping `clearDraftText()` / `collapsePill()` during pre-send rewrites (`ggppRewriting === "1"`) or when attachments/quotes are staged.
  - Detect Neon Island `blob:` / `data:image/` staged attachment previews in `composerHasStagedAttachments()` so `AutoConnectors` and `CustomInstructions` wait for `resetAfterSend()` to consume attachments cleanly without prematurely invalidating Gemini's deferred `snapshotToken`.
  - Move `InputHistory`'s `pointerdown` tracking to `window` capture and clear browsing draft state on `gemini:route` navigation.

## 0.2.212

- **Gemini Adapter, AutoConnectors & CustomInstructions (Fix Plain-Text Messages Staying in Composer After Send)**:
  - Add verified post-send residual wipe inside `scheduleBlurWhenComposerClears()` in `gemini/index.ts` for native sends (when no plugin intercepted): once a new user turn mounts or generation starts, if the exact sent plain text (or residual mention chip) is still stuck in the composer and the user has not typed (`editorWriteEpochs` + `postSendUserReengaged` + conversation guards), clear it cleanly via `setEditorElementText(ed, "")` and blur.
  - Extend `clearLexical(true)` fallback to run `deleteContentForward` / `Delete` / `deleteByCut` for stubborn plain text as well as mention chips.
  - Broaden the 220ms post-unmask verification guard in `AutoConnectors` and add it to `CustomInstructions` so late-reconciled plain text (not only mention chips) is also cleared if the user hasn't started typing.

## 0.2.211

- **Gemini Adapter, AutoConnectors, CustomInstructions & BetterQueue (Deep Fix for Stuck Mention Chip Icons in Composer on Send)**:
  - Fix `clearLexical()` retry short-circuit in `gemini/index.ts`: escalate to `clearLexical(true)` (`forceFallback`) on the macrotask retry whenever text or mention chips survive `beforeinput("deleteContentBackward")`, running `execCommand("delete")`, `Backspace`/`Delete` keydowns, and collapsed-end `Backspace` pops for atomic mention nodes instead of repeating the same short-circuited `beforeinput`.
  - Unify mention chip detection across `gemini/index.ts`, `autoConnectors`, `customInstructions`, and `betterQueue` to cover `[data-at-mention-chip], [data-mention-tool-name], .query-mention-chip, [data-mention-name], .mention-chip`.
  - Fix post-send residual wipe being skipped during live Steer / `wasGeneratingBefore === true` sends in `AutoConnectors`, `CustomInstructions`, and `BetterQueue`, fenced by `userInputSeq` so new user keystrokes are never touched; add a 220ms post-unmask guard in `AutoConnectors` against late Lexical chip reconciliation.
  - Harden `teardownSilentComposerDom()` to sweep any orphaned `[data-ggpp-silent-mask]` / `[data-ggpp-silent-shell]` nodes and extend the `beginSilentComposer("send")` watchdog to 8000ms for multi-connector rewrites.
  - Check `clearEditor()` results in `bindLexicalConnectors` with `Backspace` retry on stubborn chips, and use `composerHasTextOrChips()` across `BetterQueue`'s `fillComposerText()` and post-send draft restoration.

## 0.2.210

- **Gemini Adapter, AutoConnectors, CustomInstructions & BetterQueue (Fix Mention Chip Icons Stuck in Composer After Send)**:
  - Fix `clearLexical()` in `gemini/index.ts` so `hasChips()` never treats a collapsed selection (`sel.isCollapsed`) as covering content — preventing `beforeinput("deleteContentBackward")` from short-circuiting before `execCommand("delete")` / `Backspace` fallback runs, and add an epoch-fenced `setTimeout(0)` final retry when chips remain after microtask recovery.
  - Detect raw `[data-at-mention-chip], .query-mention-chip` nodes (even icon-only / empty-text chips) in `AutoConnectors`, `CustomInstructions`, and `BetterQueue` post-send clear waits, and retry residual composer wipes up to 3 times until both text and chips are completely cleared.

## 0.2.209

- **ChatListStatus (Fix Missing Replying Spinner on Pinned Neon Island Chats)**:
  - Recognize Neon Island UI's ligature pin icons (`keep`, `push_pin`, `keep_off`, `pin_off`) inside `isPinChrome()` so `rowHasNativeFlag()` no longer misclassifies a pinned chat's trailing pin glyph as a native flag and suppresses the `.ggpp-cls` replying spinner.
  - Offset `.ggpp-cls` to `inset-inline-end: 30px` (`padding-inline-end: 52px` on the link) on pinned Neon Island rows (`data-ggpp-cls-pinned="1"`) so the replying spinner renders cleanly beside the pin icon without overlapping it.

## 0.2.208

- **BetterMentions (Fix Top Divider on Empty Hidden Bar & Prevent False Hiding of Active/Suggested Connectors)**:
  - Remove `border-top` from `.ggpp-bm-hidden-bar` when no visible mention items precede it (`.ggpp-bm-hidden-bar--top` / `:first-child`), eliminating the stray top divider line hugging the top edge of the `@` popup.
  - Stop `isUnconnectedMentionRow` and `isUnconnectedSectionHeader` from misclassifying Base UI non-highlighted states (`data-active="false"`, `data-state="inactive"`) or native `Suggested` / `Recommended` connector groups as unconnected connectors.

## 0.2.207

- **BetterSidebar (Neon Island Multi-Nav Folding & Section Toggle Parity)**: Replace single-nav `findIslandShortcutNav` scanning in `syncSidebar()` with `findIslandShortcutNavs()`, scanning both the Primary actions `<nav>` (`Agent` `/agent`, `New chat` `/app`) and Secondary actions `<nav>` (`Library`, `Scheduled`, `Customize`, `More`) while excluding the outer wrapper, Notebooks, and Recent Chats (`近期對話` / `近期对话`) navs — fixing `Agent` not folding into the `More` menu and ensuring `Hide New chat` hides the exclusive wrapper `<div>` cleanly; also match Neon Island UI's `All` / `全部` chats section toggle in `isIslandSectionToggleProbe`.

## 0.2.206

- **CompactRightSidebar**: Stop scanning generic `<header>` / `[role='banner']` containers on non-conversation routes (such as `/customize/connectors`) and gate generic header candidates through top-right header strip geometry + right-panel signal checks, preventing the `Create custom app` / `建立自訂應用程式` button from being mistakenly replaced with a sidebar toggle icon.
- **ConnectorIcons & BetterMentions**: Re-scan already-enhanced mention chips for updated display names and late-loaded/changed native icons, persist `data-mention-tool-name` (`toolId -> name/icon`) aliases so renamed MCP connectors resolve their latest name and icon across historical chips, prioritize fresh live-captured native icon URLs over stale `betterMentions` cache, sync `betterMentions:nativeIcons` across tabs via `data:changed`, and include `row.label` + native icon `src` in `BetterMentions` pinned/revealed proxy signatures.
- **UILanguageLock, Gemini Adapter & ChatListStatus**: Prevent `UILanguageLock` from firing a premature `location.replace` when `renderedLang` is empty during hard reload and defer `history.replaceState` `?hl=` sync until after `load` completes (with same-path guard); fix `gemini/index.ts` `history.pushState`/`replaceState` cleanup check; and harden `ChatListStatus` hovered trailing menu button reveal CSS.

## 0.2.205

- **Gemini Adapter, AutoConnectors, BetterQueue, CustomInstructions, InputHistory, EditMentions & AutoConnectConnector (Fix Sent Messages Remaining in or Returning to Composer & Harden All Programmatic Clear/Restore Paths)**:
  - **Defer Post-Send Blur Until Composer Actually Clears (`gemini/index.ts`)**: Replace capture-phase `queueMicrotask(() => blurComposer())` on `Enter` / `Send` clicks and synchronous `blurComposer()` in `gemini.send()` (which fired at the capture→bubble microtask checkpoint *before* Gemini's React/Lexical/Quill submit & clear handlers ran) with `scheduleBlurWhenComposerClears()`, keeping focus, selection, and `ggppPostSendBlur` completely untouched until Gemini empties the editor (including `@mention` chips via `hasComposerEditorContent`).
  - **Mount Silent Snapshot Mask Outside React `<form>` & Clean Up Orphaned Masks (`gemini/index.ts`, `generationState.ts`)**: Mount `[data-ggpp-silent-mask="1"]` on `dockForm.parentElement` inside `[data-chat-composer-dock]` rather than inside React 19's `<form>` fiber children, exclude `[data-ggpp-silent-mask]` in `hasLiveSteerOrPendingContinuation`, tear down silent masks immediately if a zero-state shell disconnects on route transition, and mark `genStateDirty = true` on every `onSend()`.
  - **Unfocused Lexical Two-Microtask Verified Clear & Quill Inline Chip Append (`gemini/index.ts`)**: Bypass `ggppPostSendBlur` during internal `setEditorElementText` writes (canceling lingering post-send blur on non-empty writes), add epoch-fenced two-microtask `selectionchange` + `deleteContentBackward` recovery when clearing an unfocused Lexical editor (such as after `pointerdown` on the Send button), check mention chips in `isEmpty()`, and collapse/append Quill `.ql-editor` text inside the existing `<p>` containing `@Connector` chips rather than appending orphaned sibling `<p>` elements.
  - **Verified Send Acceptance, Residual Text Wipe & Safe Rollback (`autoConnectors`, `customInstructions`)**: Verify acceptance via editor clear, newly mounted `<user-query>`, or `false -> true` generation transition; trigger a one-shot Lexical `Enter` fallback when `btn.click()` fires before React syncs prompt state; wipe any residual text/chips if Gemini mounted the submitted turn in chat without emptying the composer; prevent late-accepted sends from rolling back `rawDraft` into the editor; and fall back cleanly when partial multi-connector chip binding leaves stray `@name` triggers.
  - **Eliminate Stale Draft Re-Injection Across `BetterQueue`, `InputHistory`, `EditMentions` & `AutoConnectConnector`**: Verify async Lexical/Quill clearing in `BetterQueue.enqueueComposerDraft` before blurring and await `pendingEnqueueClear` (plus `isStaleQueuedResidue` normalized matching) before `BetterQueue.sendItem` snapshots `draft`; move `InputHistory`'s Send-button capture listener to `window` + `gemini:send` and block `focusout` / `Escape` `restoreDraft()` whenever `ggppPostSendBlur`, `ggppSilentComposer`, or programmatic send flags are active; and verify main-composer `"@"` probes clear completely before blurring/unmasking in `EditMentions` and `AutoConnectConnector`.

## 0.2.204

- **Performance & Main-Thread Responsiveness (`gemini`, `betterMentions`, `betterComposer`, `messageTimestamps`, `responseTimer`, `betterQueue`, `chatListStatus`, `chatStateFavicons`, `thinkingPanel`, `hideAgentEntry`, `noStarters`, `settingsMenuCleaner`, `responseMenuCleaner`, `noShareLink`, `cleaner`, `connectorIcons`, `editMentions`, `autoConnectors`, `autoConnectConnector`, `subagentPill`, `menus`, `betterSidebar`, `compactRightSidebar`, `hideAnswerNow`, `autoDismissBreak`, `skillBlocker`, `betterModeSelect`)**:
  - **Eliminate Global Blink `:has()` Style Invalidation (`RecalcStyleDuration` down by 92%–97%)**: Anchor all 8 bare universal `:has(...)` rules in `BetterMentions` to `:is([role="menuitem"], [role="option"], .at-mentions-v2-item)` and mention menu containers (`#at-mentions-v2-panel`, `[role="menu"]`, `[role="listbox"]`); scope `:is(div, span, li):has(> ...:only-child)` wrapper rules in `SettingsMenuCleaner`, `NoShareLink`, and `Cleaner` to overlay portals and header/sidenav chrome; gate `ChatListStatus`'s 26-branch native spinner/dot `:has(...)` rule to active `[data-ggpp-cls-active="1"]` rows; and suspend `HideAgentEntry` and `NoStarters` zero-state `:has()` stylesheets (`styleEl.media = "not all"`) whenever viewing an active conversation.
  - **Synchronous-Safe `gemini.isGeneratingState()` Cache & `ResponseTimer` / `MessageTimestamps` Reflow Elimination**: Cache `gemini.isGeneratingState()` with synchronous `MutationObserver.takeRecords()` draining + route/TTL invalidation (collapsing 60+ redundant full-DOM scans per cycle to 1 while preserving zero-lag synchronous DOM test semantics) and fast-skip `.markdown` bodies in `generationState.ts`; memoize `extractOwnResponseIds`, cache turn model lists, reverse-scan `isStaleBeforeLatestUser`, and coalesce `restoreCompletedBadges` in `ResponseTimer` (eliminating $O(N^2)$ mount scans on 60-turn chats); separate `MessageTimestamps.relabel()` into a pure geometry read pass followed by batched CSS variable writes with steady-state idle short-circuiting; drop `BetterQueue`'s redundant `250ms` `getBoundingClientRect` `setInterval` in favor of its existing `ResizeObserver` + scroll/resize hooks; and deduplicate unchanged DOM attribute/class writes in `BetterModeSelect` and `ChatStateFavicons`.
  - **Zero-Allocation Streaming & Typing `MutationObserver` Fast-Rejects**: Add `isEditorOrSilentMaskNode` and `isStreamingOrEditorNode` (`parentElement` walks with `lastTarget` batch memoization and indexed `NodeList` loops) across 18 `MutationObserver` listeners, suspend `BetterComposer`'s `glowMo` ambient glow sweeps during active conversations, and ignore plain inline Markdown streaming tokens in `hasRelevantConnectorMutation` (`AutoConnectors` / `AutoConnectConnector`) while still catching inline `Continue` buttons and `@` mention popups immediately.

## 0.2.203

- **AutoConnectors, BetterMentions & Gemini Adapter (Eliminate Remaining Post-Send 2-Row Collapse Bounce, Focus-Ring Strobe, Legacy Quill `@` Timeout, and Switch Toasts)**:
  - Match Legacy Angular UI's `<infinite-scroller id="at-mentions-v2-panel" class="at-mentions-v2-panel">` and `.at-mentions-v2-item` rows in `MENTION_POPUP_SEL` / `MENTION_ITEM_SEL` (`betterMentions/dom.ts`), eliminating the `850ms` `@` popup timeout and 2-line plain-text fallback on Legacy Quill (`/u/1/app`).
  - Append single-line prompts on the same line after bound `@Connector` chips (`@Connector prompt` instead of forcing `\n`), keeping single-line prompts at single-row `64px` height throughout send without triggering Neon Island's 2-row `100px` grid or Legacy Quill's `height-expanded-past-single-line` layout.
  - Anchor `--ggpp-silent-h` on `document.documentElement` (immune to React 19 + StyleX inline `shell.style` reconciliation), wait for empty multi-row shells (`gemini.isComposerExpandedEmpty()`) to collapse back to single-row `64px` before lifting `[data-ggpp-silent-mask]`, and replace timer-only post-send blur with a synchronous capture-phase `focusin` gate + `html[data-ggpp-post-send-blur="1"]` caret suppression so Gemini's `+140–320ms` `focus()` callback never flashes `:focus-within` or caret between ticks.
  - Remove the redundant pause/resume `ui.toast` on `AutoConnectors` right-click / modal resume toggles while refreshing any hovered button tooltip in-place (preserving only the send-failure rollback toast).

## 0.2.202

- **Gemini Adapter, AutoConnectors, CustomInstructions, BetterQueue, EditMentions, AutoConnectConnector & BetterMentions (Eliminate Composer Shaking, Height Bouncing, and Mention Popup Flashing)**:
  - Add a shared reference-counted `gemini.beginSilentComposer(mode?: "send" | "probe")` transaction API (`sites/gemini/plugins/gemini/index.ts`): freezes the visible composer shell behind an inert, sub-pixel aligned visual snapshot clone (`[data-ggpp-silent-mask="1"]`), locks the underlying live shell's height (`--ggpp-silent-h`) with transitions suppressed across release, and hides transient `@` mention popups (`#at-mentions-v2-panel`, `at-mentions-menu`, CDK/Base UI mention portals) via `opacity: 0 !important; pointer-events: none !important` while keeping layout boxes and programmatic row clicks intact.
  - Wrap `AutoConnectors`, `CustomInstructions`, and `BetterQueue` pre-send composer rewrites in `beginSilentComposer("send")` until Gemini accepts submission and clears the editor (or rollback restores the draft), eliminating multi-step text/placeholder flicker, horizontal ChatBar/toolbar shifts as the Send button mounts/unmounts, `@` popup flashes, and single-row ↔ multi-row height bouncing (`64px -> 148px -> 64px`).
  - Run `AutoConnectors` real `@` chip binding (`[data-at-mention-chip="true"]`) across both Neon Island UI Lexical and Legacy Angular UI Quill editors, preserve existing mention chips when appending paragraphs on Quill, allow silently-masked mention popups in `isOverlayElementVisible`, and keep `BetterMentions` top-pinned connectors (`data-ggpp-bm-moved-to-top="1"` / `.ggpp-bm-proxy-row`) discoverable and clickable.
  - Wrap `EditMentions.syncFromMainComposer` and `AutoConnectConnector.probeConnectorsViaComposer` main-composer `"@"` probes in `beginSilentComposer("probe")`, replace `EditMentions`'s redundant 4-event synchronous Lexical deletion cascade with single-dispatch `setEditorText("")` / `defaultPrevented` clearing, and scope `quoteHelper` GG++ widget exclusions below `body`/`input-container` so modifier classes like `body.ggpp-ms-no-chevron` never block native quote detection or post-send quote dismissal.

## 0.2.201

- **Gemini Adapter, AutoConnectors, CustomInstructions, BetterQueue & ChatBar (Fix Post-Send Composer Focus Lag, Residual Native Quote Banner, and Toolbar Mutation Loop)**:
  - Release composer focus cleanly right after submitting a prompt (`gemini.blurComposer()`, coordinated with `ggppRewriting` during pre-send connector/preset injection and cancelled immediately if the user clicks or types in the composer): clears lingering Lexical/Quill selection ranges and blurs `prompt-input` / `send-button` / `stop-button` across Gemini's `+130–320ms` post-submit `focus()` callback and in-place `send-button -> stop-button` morph so the message box returns to its default unfocused state immediately instead of staying focused for several seconds.
  - Normalize Neon Island UI `[data-at-mention-chip]` labels in `extractEditorText` (prefixing `@` even when visible chip text omits `@`) and match bound chips in `bindLexicalConnectors` fallback checks so paste-converted chips never trigger a redundant second clear-and-rewrite cycle.
  - Add Neon Island UI native quote selectors (`[data-testid="composer-quote-banner"]`, `[data-testid="composer-quote-banner-dismiss"]`, `aria-hidden="true"` `reply`/`close` ligature spans, and `[data-testid="user-submitted-quote"]` history exclusions) to `quoteHelper.ts`, and automatically dismiss any residual composer quote banner once an `AutoConnectors` or `CustomInstructions` send is accepted.
  - Anchor `placeComposerChatBar` before `BetterModeSelect`'s `.ggpp-ms` chip bar (and ignore own toolbar sibling mutations in `chatBar`) to eliminate a 60fps `.ggpp-chatbar` ↔ `.ggpp-ms` DOM reordering loop next to `bard-mode-menu-button`.

## 0.2.200

- **NoStarters (Fix Starter Prompts Reappearing Under `Chat | Task` on Neon Island UI)**:
  - Separate `ISLAND_STRUCTURAL_KEEP_SEL` from `ISLAND_KEEP_SEL` in `sites/gemini/plugins/noStarters/index.ts` so the bottom flex spacer containing `[data-zero-state-composer-foot]` (`Chat | Task` toggle) still enters `hideStartersInside()` instead of being skipped by `isProtected(sib, ISLAND_KEEP_SEL)`, hiding sibling zero-state prompt suggestions while keeping the `Chat | Task` toggle and vertical centering intact.

## 0.2.199

- **UI Tooltip & AutoConnectors (Two-Line Wrapping for Long Tooltips)**:
  - Switch `#ggpp-layer .ggpp-mat-tooltip` to `white-space: pre-line` with a tighter `max-width: min(16rem, calc(100vw - 16px))` so explicit line breaks and long tooltips wrap cleanly instead of stretching into wide single-line pills.
  - Format the paused `AutoConnectors` tooltip across two balanced lines (`AutoConnectors paused\nRight-click to resume` / `自动连接器已暂停\n右键恢复`) while keeping `aria-label` normalized to a single line in `chatBar`.

## 0.2.198

- **AutoConnectors, Gemini Adapter, EditMentions, CustomInstructions & BetterQueue (Fix 3x Message Duplication on Neon Island Lexical Composer)**:
  - Eliminate the 3-tier synchronous fallback cascade in `setEditorElementText` (`sites/gemini/plugins/gemini/index.ts`): Neon Island UI's Lexical editor (`[data-lexical-editor="true"]`) accepts `execCommand("insertText")`, synthetic `beforeinput("insertText")`, and synthetic `input("insertText")` and commits all three on deferred microtasks (`0ms` synchronous DOM stays unchanged), which previously caused every `{ skipPaste: true }` or non-paste write to queue all 3 insertions sequentially and repeat outgoing messages 3 times (`msgmsgmsg`) while also turning the `"@"` popup trigger into `"@@@"` (breaking mention popup matching).
  - Dispatch `beforeinput("insertText")` first on Lexical editors and stop immediately whenever `evt.defaultPrevented` is `true` (or `execCommand("insertText")` returns `true`), preserving multiline `\n` breaks and opening `#at-mentions-v2-panel` cleanly with a single `"@"`; resolve Main-World `unsafeWindow` event/DataTransfer constructors when matching `ed.ownerDocument`, collapse `append` selections inside the last `<p>` (with `selectionchange` notification), and broaden `isLexical` to `[data-test-id="prompt-input"]` inside `[data-chat-composer-dock]`.
  - Harden `bindLexicalConnectors` (`autoConnectors`) with chip-aware `clearEditor()` retry verification, idempotent append/fallback guards, and `CustomInstructionsApi.apply()` composition (preserving `rawDraft` on rollback); add matching `defaultPrevented` single-dispatch guards in `EditMentions.applyContentEditableCompletion` and `syncFromMainComposer`, verify Lexical reconciliation + `ggppCiSending` bypass in `CustomInstructions`, and honor `ggppAcSending`/`ggppCiSending` on `BetterQueue`'s `window` capture `keydown` listener.

## 0.2.197

- **PreferTask (Reliable New-Chat Task Selection Across Neon Island & Legacy UIs)**:
  - Match Gemini's locale-invariant `jslog` VE IDs (`370079;` = Chat, `370080;` = Task) alongside expanded `zh-TW`/`zh-CN` (`對話`/`对话` + `任務`/`任务`) and `assign` labels, strip Material icon ligatures before label matching so verbose `aria-label` attributes never shadow visible tab text, deduplicate nested `[role="tab"] > button` wrappers, and recognize Base UI `[data-active]` / `[data-composite-item-active]` / `[data-state]` selection attributes.
  - Replace the premature one-shot `doneFor = r.href` lock and fixed `150ms`/`300ms` timeouts with a zero-state home-session controller (`normalizeHomeSessionKey`) + scoped `MutationObserver` + post-mount settle window (`1000ms` post-mount / `650ms` post-click, disconnecting completely once settled): survives Gemini's `+50–120ms` async zero-state reset back to `Chat` on the same tab button, catches `>300ms` delayed mounts when `[data-chat-composer-dock]` stays persistent across `Conversation -> New chat`, re-applies on same-URL `New chat` clicks and `/gem/* -> /app` returns, respects trusted manual `Chat` clicks and `Meta+.` overrides (even across `?hl=` query rewrites), and detects Legacy Angular Temporary Chat (`fonticon="close"`) as well as Island `[data-test-id="temporary-chat-zero-state"]`.
  - Hook `history.pushState`/`replaceState` in `gemini/index.ts` for immediate SPA route notifications and protect `[data-zero-state-composer-foot]` + VE `370079`/`370080` tabs in `NoStarters`.
- **HideAgentEntry (`hideAgentEntry`, New Plugin)**:
  - New Declutter/Appearance plugin (enabled by default) that hides Gemini's New-Chat Agent takeover 3D sparkle emblem (`[data-test-id="takeover-squish"]` / `zero-state-takeover-greeting .greeting-squish`) above the greeting and `"Let's get started"` Agent CTA button (`[data-test-id="zero-state-takeover-greeting-cta-button"]` / VE `388490` / `.greeting-cta-wrapper`) below the greeting while keeping `CustomGreeting` (`.ggpp-greeting`), native greetings (`<h1>`), the normal `40×40` inline aurora icon, the composer, and the `Chat | Task` toggle intact with balanced `40px` bottom spacing.

## 0.2.196

- **ChatListStatus & Gemini Generation State (Fix Blue Done Dot While Actively Replying)**:
  - Normalize `c_` conversation ID prefixes everywhere in `ChatListStatus` (`normalizeConversationId` / `sameConversationId`, including `data-conversation-id` row fallback) and `gemini/index.ts` (`net:stream-start`, `net:stream-end`, `away`, `requests`, `streams`, `findConversationRow`) so `c_`-prefixed network stream IDs and bare-hex route/link IDs never diverge onto separate keys or trigger premature `gemini:response-elsewhere` completion dots on the active chat.
  - Reconcile the active conversation row directly inside `ChatListStatus.paint()` (forcing `"live"` whenever `gemini.isGenerating()` is true and clearing stale `"done"` dots on visible active chats), broaden Island UI Stop button and active `Thinking it through...` detection (tolerating trailing chevron glyphs/ligatures and elapsed timer tokens like `1m 20s` plus `article > div > div[id]` turn wrappers), and treat a visible native sidebar spinner on the active row as actively generating.
- **ResponseModel & MessageStars (Consistent `[Actions…] → Star → Model Pill` Ordering)**:
  - Enforce deterministic inline ordering between `.ggpp-star-btn` and `.ggpp-reply-model` across both plugins (`placeModelBadge` in `ResponseModel` and `insertModelStarButton` / `placeStarOnHost` in `MessageStars`), and prefer `.buttons-container-v2` before `.actions-container-v2` in `ResponseModel` so the model pill always renders consistently after the inline Star button (and before `.spacer` when present) regardless of async mount or network arrival order.

## 0.2.195

- **Full-Repo Hover Tooltip Consistency & Pending-Timer Hardening (`UI`, `Settings`, `ChatBar`, `BetterMentions`, `EditMentions`, `AutoConnectors`, `AutoConnectConnector`, `ConnectorIcons`, `BetterQueue`, `BetterModeSelect`, `SettingsMenuCleaner`, `ResponseModel`, `MessageStars`, `Themes`)**:
  - Track pending `40ms` tooltip timers (`tipPending` + `cancelPendingTip()`) in `ui/index.ts` so quick pointer sweeps cancel cleanly and intra-button child transitions never restart the countdown; clear `data-ggpp-tooltip-pos` on `ui.tooltip(el, "")` and set explicit `"above"` placement on toast dismiss and modal close buttons.
  - Migrate all remaining slow OS `title` attributes across GG++ buttons, chips, badges, and cards to unified `data-ggpp-tooltip` + explicit `data-ggpp-tooltip-pos="above"` (including `Settings` badges/cards/hints, `ChatBar` `usageDisplay` fallback removal, `BetterMentions` presets/section buttons, `EditMentions` sync, `AutoConnectors` remove, `AutoConnectConnector` chips, `ConnectorIcons` inline badges & chips, `BetterQueue` tray buttons/quotes/text, `BetterModeSelect` mode chips, `SettingsMenuCleaner` hide button, `MessageStars` popover snippets/Unstar, `Themes` card titles, and removing `title` re-stamping on `ResponseModel` badges).

## 0.2.194

- **Unified Near-Instant Hover Tooltips (`UI`, `UsageDisplay`, `Settings`, `BetterMentions`, `SettingsMenuCleaner`, `ResponseModel`, `ChatListStatus`)**: Lower `ui` native tooltip show delay from `280ms` (`40ms` warm) to `40ms` (`0ms` warm) with `80ms` fade/hide transitions and align `UsageDisplay` tooltip delay (`200ms` -> `40ms`, hide `80ms`) so all GG++ button tooltips appear as crisply and consistently as Gemini's native buttons; migrate remaining OS `title` tooltips on GG++ buttons/badges (`UsageDisplay` modal actions, `Settings` reload pill, `BetterMentions`/`SettingsMenuCleaner` unhide buttons, `ResponseModel` badge, `ChatListStatus` indicator) to `data-ggpp-tooltip`.

## 0.2.193

- **ResponseMenuCleaner, Menus & ResponseModel (Always Show Model Footer in `...` Menu)**: Gate `.ggpp-rmc-empty-panel` on `data-ggpp-menus-ready="1"`, re-scan on `data-ggpp-menus-ready` changes, and clear `.ggpp-rmc-empty-panel` when `menus` injects items so `ResponseMenuCleaner` no longer hides the `...` menu before `Used <model> model` (`ggpp-response-model`) is mounted; omit leading `.ggpp-native-sep` dividers and step out of hidden single-child wrappers (`resolveTailInsertAnchor()`) when all native rows are hidden; support Island UI portal `[role="listbox"]` / `responseActions` trigger fallback in `menus` and add DOM/menu-only picker fallback in `ResponseModel` so finished replies always display their model footer.
- **ResponseTimer & MessageTimestamps (Purge Persisted Corrupted `7h...` Durations & Framework IDs)**: Sanitize persisted `durations`, `stamps`, and `endStamps` on load (and `sessionStorage` / `data:changed`), purging out-of-range durations (`> 1h` / `<= 0`) and invalid React/Base UI framework-ID keys (`base-ui-_r_*`, `_r_*`, etc.) back to storage, and remove corrupted existing badges in `restoreCompletedBadges()` so pre-v0.2.192 `7h 34m 55s` artifacts disappear immediately.

## 0.2.192

- **ResponseMenuCleaner (Empty Menu Shell & Matching Precedence)**: Narrow `exportToDocs.fontIcons` to `["docs", "docs_add_on"]`, enforce 3-pass matching precedence (`labelPattern` -> `testIdPattern` -> `fontIcons`), tighten wrapper-collapse CSS with `:not([role^="menuitem"])` and GG++ guards, avoid resetting `row.hidden` on unrelated rows, and hide the empty menu shell (`.ggpp-rmc-empty-panel`) whenever all response menu items are hidden.
- **BetterComposer (Neon Island New Chat Ambient Glow)**: Strip gradients/bloom shadows on zero-state wrapper containers without hiding them (`data-ggpp-bc-bg="1"`), scan deeper pseudo-elements (depth 5), ancestor shells, siblings, `mask-image`, `blur(>=8px)`, and decorative `<img>`/`<video>` layers, preserve marks across re-syncs until conversation turns mount, and observe `class`/`style` attribute mutations.
- **BetterMentions, EditMentions & Cross-Plugin React Reconciliation Hardening**: Mirror GG++ state onto React-untouched `data-ggpp-*="1"` attributes (`BetterMentions`, `AutoConnectConnector`, `SettingsMenuCleaner`, `WiderChat`, `AutoCollapse`, `UserQuotes`, `BetterQuotes`, `BetterSidebar`) so React/Base UI `className` reconciliation on hover/highlight no longer wipes hide/action controls or state classes; also suppress `pointerup`/`mouseup` leaks after `pointerdown` hide clicks in `BetterMentions`.
- **MessageTimestamps & ResponseTimer (Stale Timestamps & Multi-Hour Timer Anomaly)**: Reject React 19 `useId()` / Base UI framework IDs (`base-ui-_r_*`) in `isStableDomId()`/`isStableTimerId()`, query server IDs in strict priority order, prevent occurrence-0 fallback stealing on repeated prompts, add chronological self-healing for model timestamps, expire stale `runningByConv`/`startedAt`/`data-ggpp-duration-ms` entries (`MAX_RUNNING_AGE_MS = 1h`), and clear `runningByConv` on send.
- **ChatListStatus (Neon Island Spinner Alignment)**: Adjust Island UI `.ggpp-cls` trailing offset from `inset-inline-end: 22px` to `8px` (and link `padding-inline-end` from `44px` to `32px`) so GG++'s active-chat spinner aligns horizontally and vertically with Gemini's native sidebar spinner.
- **CompactRightSidebar & MessageStars (Plain-Div Island Top-Right Pills & Star Anchor)**: Discover `Computer`, `Getting started`, and sibling right-panel pills in plain-`<div>` Island UI top-right header strips without tripping on hidden mobile headers, and anchor `MessageStars`'s top-bar Star button to the leftmost visible top-right pill with automatic re-mount on React re-renders.
- **SubagentPill (Multi-Turn Aggregation)**: Aggregate running subagent counts across all active turns in the conversation (raising `MAX_RECENT_SCOPES` from `3` to `12`) while filtering out completed turns.
- **ResponseModel (Subagent-Running Messages)**: Apply the active-turn picker fallback immediately when `responseActions` mounts (including pre-`r_<hex>` responses via `WeakMap`) so messages with running subagents display their model badge before `gemini:generating(false)` fires, while still yielding to server-confirmed metadata.
- **Settings `Recent` Tab (True Most-Recently-Updated Ordering)**: Derive exact build-time plugin update timestamps from git history + uncommitted edits (`__GGPP_PLUGIN_UPDATED__`), preserve full ISO-8601 precision in `KernelFacade`, and sort the `Recent` tab strictly newest-first.

## 0.2.191

- **ResponseMenuCleaner & SettingsMenuCleaner (Neon Island Menu Icon Ligature Stripping)**: Strip `.lumi-symbols`, `.google-symbols`, `[fonticon]`, `[data-mat-icon-name]`, `[style*="font-variation-settings"]`, and `[aria-hidden="true"]` icon nodes in `responseMenuCleaner` `extractItemText()` (and add `[style*="font-variation-settings"]` to `settingsMenuCleaner`) so Island UI rows like `Draft in Gmail` and `Export to Docs` no longer prepend icon ligature text and fail built-in hide rules; trigger follow-up scans on response `...` trigger clicks, allow overlay mutations inside `[data-chat-scrollport]`, set `row.hidden = true`, and collapse single-child wrappers around hidden rows.
- **BetterComposer (Neon Island New Chat Blue Glow)**: Extend `Hide blue ambient glow` (`HIDE_BLUE_BACKGROUND_CSS` + `syncIslandAmbientGlow()`) to Neon Island UI zero-state (`[data-chat-island-root]`, `[data-chat-container]`, `declared-route-island-page`), detecting and hiding decorative blurred/gradient/canvas/pseudo-element ambient glow layers while strictly protecting the greeting, composer, and `Chat | Task` toggle.
- **CompactRightSidebar & MessageStars (Island Top-Right Header Fallback)**: Expand `CompactRightSidebar` discovery to `header`, `[role="banner"]`, `remy-plan-pill`, and Island UI conversation top-right pills (such as `Getting started` / `Computer`) even when `conversation-actions-menu-icon-button` is absent; add a top-bar Star button fallback in `MessageStars` that anchors beside `[data-ggpp-rsb="1"]` / `remy-plan-pill` whenever `conversation-actions-menu-icon-button` is not mounted.

## 0.2.190

- **Tooltip Placement Alignment (`MessageStars`, `UI`, `BetterSidebar`)**: Switch `MessageStars` action-bar button (`Star`/`Unstar`) tooltip from `"below"` to `"above"` so it aligns with native Gemini action-bar buttons and no longer overlaps the bottom composer (auto-flipping to `"below"` near the top edge); reset `tipEl.style.left`/`top` to `0px` before measuring `offsetWidth`/`offsetHeight` in `ui/index.ts` so prior right-edge tooltips never skew horizontal centering; switch `BetterSidebar` `New chat` (`+`) button from OS `title` to native-styled `data-ggpp-tooltip` (`"above"`).

## 0.2.189

- **ChatListStatus (Neon Island Icon Conflict)**: Remove `a[href]` exclusion in `rowHasNativeFlag()` so native red flags inside Island UI conversation links are detected; add `.lumi-symbols`, `outlined_flag`, red-tint SVG detection, `rowShowsNativeSpinner()` delegation, `[aria-busy="true"]` / `[data-testid*="flag|spinner|loading|progress"]` CSS `:has()` guards, and nested-icon cache signature invalidation so `.ggpp-cls` never conflicts with native flags or spinners.
- **UsageDisplay (Hover Tooltip Reliability)**: Add document-level capture delegation (`pointerover`/`pointerout`/`focusin`/`focusout`) with Text-node normalization, lazy `document.body` mounting & detached-node re-attachment, sibling-leave filtering inside `.ggpp-chatbar`, duplicate-enter timer preservation, explicit `display: block`/`none` toggling, fallback tooltip colors, `z-index: 2147483200`, and 200ms hover delay so the usage ring tooltip always responds on hover.
- **BetterMentions, AutoConnectors, AutoConnectConnector & EditMentions (Filter Uninstalled / Disabled Connectors)**: Add shared `isUnconnectedMentionRow()` and `isUnconnectedSectionHeader()` detection to hide uninstalled/unconnected/disabled connectors in the `@` popup (`hideUnconnected`, default on) and exclude them from DOM harvesting; reconcile discovered connector catalogs against live unfiltered `@` popups instead of appending forever, respect `BetterMentions` hidden items in `AutoConnectors`, and add one-click removal for stale unselected catalog entries.

## 0.2.188

- **ChatListStatus (Neon Island Alignment)**: Align `.ggpp-cls` status spinner/dot to `inset-inline-end: 22px` on Island UI sidebar rows (`[data-sidenav-island-root], [data-test-id="side-nav"]`) so it lines up vertically with native pin and progress icons, and increase link `padding-inline-end` to `44px` to prevent long titles from overlapping.
- **ResponseModel (Neon Island Fetch & ID Recovery)**: Resolve relative same-origin URLs in `netHook.ts` `wrapFetch()`/`wrapXhr()` so Island UI `batchexecute` (`hNvQHb`/`otAQ7b`) and `StreamGenerate` model metadata are captured again; broaden `responseIdOfElement()` for locale-independent Island turn/response IDs and `data-testid` variants; pre-capture active picker model on `gemini:send` and parse `aria-label` model names; observe `data-test-id`/`data-testid`/`role` changes in `gemini/index.ts` so negative-cached elements re-match dynamically.
- **CompleteToast & ResponseNotification (Prevent Premature Away Alerts)**: Extend `rowShowsNativeSpinner()` in `generationState.ts` to recognize Neon Island sidebar spinners (`.lumi-symbols`/`.google-symbols` ligatures, animated SVG/CSS rings, `[aria-busy="true"]`, `[data-testid*="spinner|loading|progress"]`) and normalize `c_` prefixes in `findSidebarRowForConversation()`; prevent `e.away === true` events from bypassing sidebar spinner checks via the active foreground chat finalized DOM; add sidebar-spinner retry observer to `completeToast`.
- **AutoConnectors & AutoConnectConnector (Neon Lexical Binding)**: Bind real Lexical `@` mention chips via `#at-mentions-v2-panel` selection with verified text fallback and Lexical `Enter` send fallback; ignore closing/hidden Base UI overlays (`[data-closed]`, `[data-ending-style]`, `opacity: 0`) on `Enter`; detect `#at-mentions-v2-panel` mounted inside `[data-chat-composer-dock]` in MOs; deduplicate `.sr-only` double-text on Neon chips; expand reconnect card ancestor depth and `zh-TW` labels.

## 0.2.187

- **Neon / Island UI Parity & P1 Performance Optimization**: Completed remaining Island UI adaptations and eliminated P1 polling/reflow overhead across 22 plugins:
  - **BetterModeSelect**: Support Island UI `[role="menuitemradio"]` model menus (`findModelMenuOptions`, stable slug IDs without `data-test-id`, Base UI / Floating UI `silently()` hiding and `Escape` cleanup, and `[data-testid="bard-mode-menu-button"]` CSS parity).
  - **BetterMentions & EditMentions**: Ignore closing Base UI mention popups (`[data-closed]`, `[data-ending-style]`, `opacity: 0`), suppress `[data-highlighted]` double-highlights, place `.ggpp-bm-hidden-bar` cleanly in `#at-mentions-v2-panel`; recognize Neon edit-message hosts (`[data-testid="user-query"]`, `[data-testid="latest-turn-exchange"]`, `article[aria-label="Conversation"] [role="region"]`), use Lexical-safe insertion/deletion, yield to native `#at-mentions-v2-panel`, and coalesce input microtasks.
  - **BetterSidebar, CompactRightSidebar, ChatListStatus, Menus, CustomGreeting & Gemini Theme**: Fix Island batch-delete (`data-testid` + menu/dialog fallbacks), exclude Chinese recent-chat lists from shortcut scanning, hide batch controls when collapsed, fix dark-theme `compactRightSidebar` icon contrast (`html[data-color-scheme="dark"]` / `:root[data-ggpp-theme="dark"]`), add `gemini.theme()` Island scheme detection and `extractEditorText()` mention-chip dedup, reserve trailing padding for `chatListStatus`, fix `menus` Island settings classification without `<mat-icon>`, and remove 500ms/1500ms/class-attribute polling storms.
  - **BetterQueue, Connectors & Instructions**: Batch-read/write `syncPos()` and pause 250ms timer when tray is hidden, add `zh-TW` (`刪除|關閉`) and `.lumi-symbols` support, hoist `.ggpp-q-slot` to dock level, fix Lexical clear-before-rewrite race in `autoConnectors`/`customInstructions`, and filter composer mutations in `connectorIcons`, `autoConnectConnector`, and `skillBlocker`.
  - **MessageStars, BetterNavigator, ThinkingPanel, ResponseTimer & Notifications**: rAF-coalesce `syncNavMarks()`, remove 700ms/1000ms idle polling, make `betterNavigator.setMarks()` incremental with `ResizeObserver` + rAF-locked scroll tracking, scope `thinkingPanel` live sweep to the latest active turn with `WeakSet` gradient caching, keep `responseTimer` 100ms tick text-only, and dedupe subagent checks in `responseNotification`/`completeToast`.

## 0.2.186

- **Island UI / Neon P0 Performance Optimization**: Eliminated main-thread jank and typing lag caused by global `MutationObserver` storms and forced synchronous layouts across 13 core modules:
  - **Gemini Adapter & GenerationState**: Short-circuit `checkRoute()` before sidebar scanning, gate the 700ms fallback interval to background/active states, filter pure Lexical typing mutations and add `runWatchers()` negative caching, make `gemini.messages().text` a lazy getter, cache `editor()`/`scroller()` fast paths, and stop `hasRunningSubagents` from falling back to full-document `button, span, div` scans.
  - **ChatBar & InputHistory**: Remove `document.body` fallback observer on Island desktop, rAF-batch `place()` while ignoring Lexical edits, and fast-path non-navigation keys in `inputHistory` before touching `gemini.editor()`.
  - **BetterMentions, BetterModeSelect & Menu Cleaners**: Exclude Lexical typing inside `[data-chat-composer-dock]` from `betterMentions` urgent overlay mutations, check open popup candidates before reading editor caret/rect, remove `betterModeSelect`'s `document.body` full-tree `style` observer on Island UI, and stop `settingsMenuCleaner`, `responseMenuCleaner`, `cleaner`, and `noShareLink` from running 60fps full-document scans on chat/typing mutations.
  - **SubagentPill & HideAnswerNow**: Text-prefilter candidates before `getBoundingClientRect`/`getComputedStyle`, cap scans to the last 3 turns, remove `style`/`characterData` body storms, and replace `hideAnswerNow`'s global `:is(div, span):has(...)` CSS with targeted attribute marking.
  - **MessageTimestamps & ChatStateFavicons**: Fast-path `markUserScroll` keydown checks, batch-cache `relabel()` clean text/keys to eliminate $O(N^3)$ cloning and redundant `--ggpp-ts-*` style writes, cache `Intl.DateTimeFormat` and anchor measurements, and cache `chatStateFavicons` draft state + 8-frame Canvas PNG DataURLs while reusing a single `<link id="ggpp-favicon">`.

## 0.2.185

- **CustomGreeting**: Consolidate Classic and Island UI home greeting replacement into a single `syncHomeGreeting()` owner so duplicate greetings can never appear; hide native headings via both `data-ggpp-greet-hidden="1"` and adjacent-sibling CSS (`.ggpp-greeting + :is(h1, h2, [role="heading"], ...)`) so Angular `[class]` / `lm-fade-in-up-animation` updates can never un-hide the native heading (e.g. `"What can I take off your plate?"` or `"Toss me your next task"`), and observe delayed heading hydration on `Chat` ↔ `Task` switches.

## 0.2.184

- **NoStarters**: On Island UI New Chat, stop hiding the `flex: 1` bottom-half spacer sibling of `[data-chat-composer-dock]` and the `Chat | Task` toggle inside it; descend into the spacer and hide only the starter recommendation list so the New Chat composer stays vertically centered and the `Chat | Task` toggle remains visible.

## 0.2.183

- **ThinkingPanel**: Fix `Thinking it through` display and collapse regression from `v0.2.182` — scope `overflow-y: auto` and `data-ggpp-tp-unclip="1"` strictly to non-collapsed panels (`:not(:has([aria-expanded="false"]))`), strip `data-ggpp-tp-unclip` immediately on `[aria-expanded="false"]`, and remove the blanket `height: auto` override on nested thinking step divs so Island UI accordions expand and collapse cleanly.

## 0.2.182

- **BetterModeSelect**: Track each mounted model switcher individually, re-attach `.ggpp-ms` chip bars automatically when React/Angular reconciles the composer after sending a message, clear `body.ggpp-ms-hide` on switcher unmount, and only hide a native model picker when its own replacement chip bar is mounted directly beside it (also supporting `[data-testid='bard-mode-menu-button']`).
- **CustomGreeting**: Ignore screen-reader-only headings (`sr-only` / `"Conversation with Gemini"`) in both `gemini.SEL.greeting` and home greeting sync, remove the Lexical-only gate, handle `h1`/`h2`/`[role="heading"]` Task-mode headings, and clear immediately when the first message mounts.
- **ThinkingPanel**: Unclip inner `overflow: hidden`/`clip` and `mask-image` fade wrappers inside open and live-streaming thinking panels (`data-ggpp-tp-unclip="1"`) plus multi-level expanded Island UI accordion wrappers so scrolling never truncates top or bottom lines while keeping collapsed accordions closed.
- **NoStarters & BetterSidebar**: Protect model picker controls and `.ggpp-ms`/`.ggpp-chatbar` from zero-state starter hiding, and prevent Island UI `Header actions on hover` from hiding section toggle rows while broadening `New chat plus` Filter button matching.

## 0.2.181

- **BetterSidebar**: Added Island UI support for `New chat plus` (mounts `+` next to the chats header Filter button) and `Header actions on hover`.
- **CustomGreeting**: Replaced Island UI Task-mode native StyleX `<h1>` greetings (e.g. `Let's cross something off your list`, `Let's get to work`) in place and handled live Chat ↔ Task mode transitions.
- **BetterModeSelect**: Guarded `body.ggpp-ms-hide` so the native model picker is never hidden unless connected `.ggpp-ms` model chips are actually rendered.

## 0.2.180

- **Menus / ResponseMenuCleaner**: Fixed Island UI StyleX cloned `[role="menuitem"]` layout where outer `display: block` wrappers stacked icon, label, and chevron vertically (`86px`) and emptied icon wrappers caused a ~40px double-gap in the GG++ flyout.
- **CustomGreeting**: Mounted rotating custom greeting cleanly above the composer on Island UI New Chat pages (where Gemini renders no native `<h1>` greeting).

## 0.2.179

- **MessageStars**: Matched Island UI native response action bar (`32×32`, `rgb(230, 230, 230)` / `rgb(31, 31, 31)`, `20px` `Luminous Symbols` `star` glyph with `FILL` 0→1 toggle) and top bar (`36×36`, `rgb(227, 227, 227)`, `24px`) while preserving user-turn muted opacity.
- **CompactRightSidebar**: Aligned Island UI collapsed top-bar icon buttons (`Computer` / right sidebar) to native `36×36` and `rgb(227, 227, 227)` / `rgb(31, 31, 31)`.

## 0.2.178

- **SubagentPill**: Anchored running/background status regexes, suppressed stale running pills on completed/finalized turns and completion banners, excluded Island UI user prompts, expanded thinking prose, nav/dialog chrome, and hidden/`sr-only` nodes, added attribute observation and immediate unmount on route change.
- **GenerationState / ResponseTimer / ChatStateFavicons / HideAnswerNow**: Excluded Island UI user prompts, sidebar titles, composer, and GG++ own wrappers from `generationState`; rejected negated/ended subagent phrases (`No subagents running`, `没有子代理正在运行`, etc.); cleared terminal error/stopped `hasCompletedSubagentsAwaitingReply`; prevented `responseTimer` prose false-matches and stale ticking on `gemini:generating(false)`; fixed `chatStateFavicons` visible-tab stale `"rotate"`; cleared recycled `hideAnswerNow` attributes.

## 0.2.177

- **ChatListStatus**: Restored Gemini's native `Luminous Symbols` `progress_activity` ligature spinner glyph on both Island UI and Classic UI instead of the fallback hand-drawn SVG arc.

## 0.2.176

- **BetterMentions / EditMentions / Menus**: Fixed Island UI `@` mentions menu (`#at-mentions-v2-panel`) where visual item/header wrappers carry `aria-hidden="true"`, added `輸入文字即可搜尋更多內容` footer detection, and prevented `menus` from tagging `@` mention panels.
- **BetterQueue / Gemini Lexical Editor**: Fixed Lexical clear-before-paste (`beforeinput` `deleteContentBackward` before `execCommand("delete")`), multiline/NBSP/ZWSP normalization, async clear/settle before retry, composer-scoped `sendButton()`, Island UI `SEL.userQuery`, and `Enter` fallback on stalled Lexical sends.
- **CompactRightSidebar**: Collapsed the top-right `Computer` / `電腦` pill into a compact circular laptop icon button (`data-ggpp-rsb-kind="computer"`) alongside the right-sidebar icon button.
- **Island UI Codebase Sweep**: Fixed similar `aria-hidden`, Lexical mutation, multiline NBSP, and `#at-mentions-v2-panel` collision/matching bugs across `autoConnectConnector`, `inputHistory`, `settingsMenuCleaner`, `responseMenuCleaner`, `skillBlocker`, `cleaner`, `noShareLink`, `connectorIcons`, and `betterSidebar`.

## 0.2.175

- **BetterSidebar (Island UI)**: Fold Island UI sidebar quick-entry links into the More section and auto-collapse Notebooks.
- **Island UI Plugin Parity (Batch A & B)**: Complete Island UI selector, DOM, and behavior support across `Incognito`, `NoShareLink`, `BetterLinks`, `Cleaner`, `AutoRetry`, `AccountSwitcher`, `NoStarters`, and `StreamerMode` with unit tests.
- **Island UI Final Polish**: Render a self-contained inline `<svg>` spinner in `ChatListStatus` instead of relying on `<mat-icon>` ligature fonts; add Island UI temporary-chat active selectors in `PreferTask`; extend `gemini.SEL` (`overlay`, `tempChatButton`, `zeroState`) for Island UI portals and containers; and cover `[data-base-ui-portal]` / `[data-floating-ui-portal]` menus in `SettingsMenuCleaner` anti-flicker CSS and `isOverlayMutation`.

## 0.2.174
- **BetterModeSelect (P0 Island UI Freeze Fix)**: Scope `alignModelMenu()` strictly to legacy Angular CDK overlays (`.cdk-overlay-pane, .cdk-overlay-popover`), skipping Island UI BaseUI/FloatingUI Poppers completely so BaseUI's native `autoUpdate` positioning loop is never deadlocked, and guard `overlayObserver` with a re-entrancy lock (`isAligning`) plus `disconnect()` protection while keeping `markTriggerChevrons()`.
- **MessageTimestamps & ResponseTimer (Multi-Response Turn Isolation)**: Prevent consecutive assistant responses within the same turn (e.g. background subagent wakeups) from overwriting earlier `endAt` timestamps, borrowing `m0` or `ownerUserT + 1000` fallbacks, sharing turn/response keys (`#${inTurnIdx}` disambiguation), crossing badge scopes inside `restoreCompletedBadges()`, or reusing `lastFinished.startAt` after a new `model-response` mounts.
- **ThinkingPanel (Island UI Expanded Scroll Fix)**: Ensure expanded `[data-testid="spark-thinking-steps"]` and `[data-testid="chat-turn-thinking"]` bodies carry `overflow-y: auto !important; overscroll-behavior: contain;` and unlock inner single-child accordion wrappers (`overflow-y: visible !important; max-height: none !important;`) so long thinking traces scroll cleanly without bottom-line clipping.
- **Generation State & Completion Guards (Intermediate-State False Completion Fix)**: Expand parallel/background task detection (`Running tasks in parallel`, `Working in the background`, and Chinese equivalents) across `generationState` and `SubagentPill`; add `hasCompletedSubagentsAwaitingReply()` (latest-response scoped with a 20s safety cap to prevent historical hangs), extend settle to `2000ms` during `Finished thinking` empty-body gaps and raise `SUBAGENT_SETTLE_MS` to `6000ms`; keep `gemini.isGenerating()` `true` while `endTimer` is active, guard background-tab fast-path settlement, pass `hasPromptContent: gemini.hasUserPromptContent` in `BetterQueue`, and wire subagent/awaiting-reply guards into `ResponseNotification` and `CompleteToast`.

## 0.2.173

- **BetterModeSelect**: Fix Island UI BaseUI Popper positioning and 27px `--available-height` clamping by aligning the outer popper wrapper and clearing stale inner `[role="menu"]` fixed/inset overrides; fix `ggpp-ms-no-chevron` hiding Island UI `<span>keyboard_arrow_down</span>` chevrons.
- **BetterQueue & Model Name Extraction**: Strip Material Symbols ligature tokens (e.g. `keyboard_arrow_down`, `expand_more`) via shared `cleanModelName()` / `extractModelTriggerName()` across `BetterModeSelect`, `BetterQueue` (including persisted items), and `ExportChat`; collapse empty Lexical selection inside `<p>`, add async `skipPaste` fallback (`execCommand`/`beforeinput`/`input`) when Lexical drops synthetic paste events, and add `enterkeyhint="send"` Enter fallback so queued messages send reliably on Island UI.
- **Native Tooltip**: Replace single-line `inline-flex` pill clipping on `#ggpp-layer .ggpp-mat-tooltip` with wrapped `border-radius: 8px` layout so long tooltips never clip on left/right edges.
- **BetterNavigator**: Deduplicate Island UI `[data-at-mention-chip="true"]` text extraction in `messageText` and outline labels (fixing `@Gemini NotebookGemini Notebook` duplication).
- **Island UI Visual & Selector Parity**: Align `.ggpp-chatbar-btn` icon color (`rgb(230, 230, 230)` dark / native light) and `.ggpp-rmc-fallback` menu rows (`36px` height, `8px` padding, `rgb(230, 230, 230)` dark) to Island UI native chrome; add `[data-chat-composer-dock] form` alignment for `SubagentPill`, `[data-testid="chat-turn-thinking"]` scroll/max-height rules for `ThinkingPanel`, `data-testid*=` right-panel variants for `CompactRightSidebar`, and Traditional Chinese (zh-TW) selectors/labels across `Gemini`, `ChatBar`, `HideAnswerNow`, `PreferTask`, `SettingsMenuCleaner`, `Settings`, `BetterMentions`, and `UsageDisplay`.

## 0.2.172

- **NoDictation & ChatBar**: Collapse Island UI's 3-column composer trailing track (`44px`) and empty `.ggpp-chatbar` reservation when the voice/dictate button is hidden, and add zh-TW/zh-CN voice button label matching (`語音輸入` / `聽寫` / `听写` / `语音` / `麦克风`).
- **Hidden-Element Wrapper Space Audit**: Collapse single-child outer wrapper containers left behind by hidden native controls across 7 plugins (`BetterModeSelect`, `ResponseMenuCleaner`, `HideAnswerNow`, `NoSidebarIdentity`, `BetterSidebar`, `NoStarters`, `Cleaner`).
- **BetterQueue & Lexical `setEditorText`**: Replace destructive `replaceChildren()` on Island UI Lexical editors with native selection sync + `ClipboardEvent("paste")` so React state and the Send button update reliably, add Island Send/Stop & `generationState` selectors, and wait for Lexical text reconciliation before clicking Send (preserving v0.2.171 image attachment clearing).
- **ConnectorIcons & Sibling Mention/Chip Plugins**: Prefer visible chip display names over opaque Island UI `data-mention-tool-name` machine IDs (e.g. `custom_mcp__*` / `notebooklm_mcp`) across `ConnectorIcons`, `EditMentions`, `AutoConnectors`, and `AutoConnectConnector`; preserve text labels on generic `fallback-plug` icons in compact mode; hide nested Island native icons; and add Island UI portal + Traditional Chinese (`連接器` / `提及` / `電腦` / `子代理程式`) support across `BetterMentions`, `CompactRightSidebar`, and `SubagentPill`.
- **MessageStars**: Align idle `.ggpp-star-btn` on Island UI to exact native Copy gray (`rgba(255, 255, 255, 0.55)` in dark mode, `rgba(0, 0, 0, 0.55)` in light mode) while preserving hover and starred orange/gold states.

## 0.2.171

- **ResponseTimer**: Re-home the Island UI response timer cleanly beside `[data-testid="spark-thinking-steps-header"]` without shifting the header row.
- **Island UI Icon & Star Colors**: Replace bright `currentColor` fallbacks on `--gem-sys-color--on-surface-variant` with muted Island UI grays across ChatBar, BetterModeSelect, CompactRightSidebar, AutoCollapse, and MessageStars.
- **BetterModeSelect**: Remove `[role="menu"]` from the popup cloak selector and add a 120ms `@keyframes` reveal fallback so Island UI model menus never stay hidden, alongside menu transform/observer fixes.
- **BetterQueue**: Detect, capture, and clear Island UI composer preview `<img>` attachments (`blob:` / `data:image/`) when queueing mid-reply or via `Alt+Enter`.
- **Island UI CSS & Positioning Polish**: Refine tooltips, usage display geometry, sidebar/chatbar layout, and Island UI CSS rules across plugins.

## 0.2.170

- **MessageTimestamps**: Fix model-response timestamp drifting right on Island UI when the thinking header or reply text is flush with the host's left padding (`rawOffset === 0`) instead of falling through to trailing StyleX icon ligatures (`keyboard_arrow_down`) or nested steps, and snap running-timer header rows back to the response column edge.

## 0.2.169
- **New Chat Zero-State & Scope-Guard Hardening (`gemini`, `customGreeting`, `noStarters`, `cleaner`, `connectorIcons`, `betterModeSelect`)**:
  - **BetterModeSelect**: Tightened chevron-hide CSS (`> .mat-icon:last-of-type:not(:first-of-type)`, `> svg:last-of-type:not(:first-of-type)`, plus explicit chevron/arrow class selectors) so single-icon model buttons never hide their primary icon.
  - **Cleaner**: Added `:not(:has(.ggpp-greeting, [data-chat-composer-dock], input-container, [data-test-id='bard-mode-menu-button']))` container guards to `[data-test-id*='upgrade'|'upsell'|'promo']` rules so broad promo/upsell wrappers can never hide the greeting, composer, or model picker.
  - **ConnectorIcons**: Excluded composer, top-bar, sidebar, and zero-state ancestors (`EXCLUDED_CHIP_ANCESTOR_SEL`) and checked `isInsideUnsafeAncestor(chip)` directly so mention chip replacement only touches real chat messages.
  - **CustomGreeting & Gemini**: Extended `gemini.SEL.greeting` to Island UI zero-state `h1` headings and added Lexical composer placeholder detection/restoration (`aria-placeholder` and sibling placeholder node) on New Chat.
  - **NoStarters**: Extended zero-state starter-card hiding (`[data-testid*='suggestion'|'starter'|'prompt-card'|'recommended' i]`) and `[data-chat-composer-dock]` keep-guards to Island UI `[data-chat-island-root]`.

## 0.2.168
- **CompactRightSidebar**: Fixed regression on Gemini Neon Island UI where `[data-header-mode="desktop-overlay"]` matched the entire `chat-container` (`rect: 820×999`), turning New Chat buttons/icons into right-sidebar icons. Removed `[data-header-mode]` from `gemini.SEL.topBar` and `findRightSidebarEntryButtons`, added strict chat-content scope guards, and scoped Island UI top-right panel detection cleanly to the sibling container of `[data-test-id="conversation-actions-menu-icon-button"]` (such as `remy-plan-pill`).
- **HideFooterDisclaimer**: Added `[data-chat-composer-dock] > p` to hide Gemini Neon Island UI's `"Gemini is AI and can make mistakes."` footer disclaimer cleanly with `visibility: hidden` without shifting the composer.
- **ResponseModel**: Stripped Material Symbols ligature icon text (e.g. `keyboard_arrow_down`, `expand_more`, `arrow_drop_down`, and `[aria-hidden="true"]` icon spans) in `extractPickerModelName()` so inferred model badges display cleanly (e.g. `"Neon"` instead of `"Neon keyboard_arrow_down"`).

## 0.2.167
- **Complete Gemini Island UI Adaptation (Sidebar, Messages, Composer & Menus)**: Extended dual-architecture Island UI DOM selectors and layout handling across all remaining sidebar, conversation, composer, and overlay menu plugins (`betterSidebar`, `chatListStatus`, `compactRightSidebar`, `customSidebarIdentity`, `noSidebarIdentity`, `settings`, `menus`, `settingsMenuCleaner`, `betterQuotes`, `userQuotes`, `hideAnswerNow`, `messageStars`, `messageTimestamps`, `responseMenuCleaner`, `responseModel`, `responseTimer`, `subagentPill`, `thinkingPanel`, `autoConnectConnector`, `autoConnectors`, `autoDismissBreak`, `betterComposer`, `betterMentions`, `betterModeSelect`, `betterNavigator`, `betterQueue`, `cleaner`, `connectorIcons`, `editMentions`, `hideFooterDisclaimer`, `preferTask`, and `gemini` core).

## 0.2.166
- **Gemini Neon Island UI Full Plugin Pass (`gemini`, `messageStars`, `responseModel`, `responseMenuCleaner`, `settings`, `chatListStatus`, `recentTopics`, `betterSidebar`, `noSidebarIdentity`)**: Added Island UI selectors for model-response action bars (`[data-testid="chat-response-action-bar"]`, `[data-testid="response-thumbs-up-button"]`), sidebar conversation rows/titles (`div[data-test-id="conversation"]`, `span[data-test-id="conversation-title"]`), and sidebar account/settings footer (`[data-test-id="side-nav"] div:has(> [data-test-id="settings-and-help-button"])`), enabling `MessageStars`, `ResponseModel`, `ResponseMenuCleaner`, GG++ sidebar settings launcher, `NoSidebarIdentity`, and sidebar status plugins on the new React + StyleX UI.

## 0.2.165
- **Gemini Neon React + StyleX Island UI Adaptation (`gemini`, `chatBar`, `betterQueue`, `responseTimer`, `messageTimestamps`, `messageStars`, `noDictation`, `widerChat`, `skillBlocker`, `betterComposer`)**: Added dual-architecture DOM selectors and layout support for Gemini's new React + StyleX Island frontend (`declared-route-island-page`, `[data-chat-island-root]`, `[data-chat-composer-dock]`, Lexical `[data-test-id="prompt-input"]`, `section[data-test-id="user-query"]`, `section[data-test-id="model-response"]`, `[data-model-response-turn-id]`, `[data-chat-scrollport]`, `[data-testid="spark-thinking-steps-header"]`, `[data-testid="user-turn-actions"]`, and `[data-sidenav-island-root]`), mounting `.ggpp-chatbar` cleanly inside the composer pill's trailing grid track while preserving full classic Angular compatibility.

## 0.2.164

- **BetterMentions, EditMentions & AutoConnectConnector**: Adapt to Gemini's updated `@` mention popup where the bottom `View all connectors` row is replaced by `Type to search for more`—recognize search-hint footer rows (EN/ZH) as non-reorderable `fixedFooter` items, exclude them from keyboard navigation (`ArrowDown`/`ArrowUp`/`Enter`) and mention/connector catalog harvesting, add `.cdk-overlay-popover`/`:popover-open` detection with deferred `rAF` scanning, and set explicit sans-serif `--ggpp-font` on `.ggpp-bm-hidden-bar` and injected popup UI to prevent serif font fallback.
- **Menus, SettingsMenuCleaner, ResponseMenuCleaner & BetterModeSelect**: Mark skipped `.cdk-overlay-popover` panels with `data-ggpp-menus-ready="1"`, extend `overlayHost`, model-picker alignment/compaction, and dialog host selectors (`AutoConnectConnector`, `AutoDismissBreak`) to `.cdk-overlay-popover`, and set explicit sans-serif `--ggpp-font` on `.ggpp-smc-footer`, `.ggpp-smc-revealed-group`, and `.ggpp-rmc-moved-item.ggpp-rmc-fallback`.

## 0.2.163

- **Menus, BetterSidebar & SettingsMenuCleaner**: Apply the same Frame-0 pre-paint `opacity: 0` cloak (with 120ms safety reveal and close-time reset) to all `.cdk-overlay-popover` menus (conversation `...` menus, sidebar overflow menus, and Settings popover menus) so every customized popover reveals in one clean frame without flashing the original menu first.

## 0.2.162

- **ResponseMenuCleaner & Menus**: Add a pre-paint `opacity: 0` cloak (with 120ms safety reveal) on newly opened `.cdk-overlay-popover` response `...` menus and align `menus` popover attachment to `nextFrame`, eliminating the 1-frame flash of the uncleaned native menu while preserving clean first-click open and outside-click dismiss.

## 0.2.161

- **ResponseMenuCleaner**: Restrict `focusout` capture guard strictly to synchronous `mutating` hides (removing the 260ms post-hide window) and only apply focus/inert transitions on newly hidden rows so clicking outside the response `...` menu always closes it on the first click.
- **BetterSidebar & SettingsMenuCleaner**: Apply the same `.cdk-overlay-popover` `requestAnimationFrame` deferral so sidebar overflow and settings popover menus never race Angular's first-open `showPopover()` lifecycle.

## 0.2.160

- **ResponseMenuCleaner & Menus**: Defer DOM mutations on `.cdk-overlay-popover` menus to `requestAnimationFrame` (and require `isVisible(p)`) while keeping `inert` / `focusout` protection so Angular completes its first-click `showPopover()` lifecycle without self-closing.
- **MessageTimestamps**: Wrap individual `data-ggpp-ts` writes (including `gemini.watch` mount passes) in `preserveBottomPin` so chat-switch timestamp hydration never pushes a bottom-pinned chat upward.

## 0.2.159

- **ResponseMenuCleaner & Menus**: Check HTML `:popover-open` state before mutating `.cdk-overlay-popover` menus, mark hidden native rows `inert` + `tabIndex=-1`, and guard against transient `focusout` during row hiding so the first click on a response `...` menu always opens reliably.
- **ResponseNotification & CompleteToast**: Bypass Chromium background-tab timer throttling via unthrottled `MutationObserver` microtasks and fast-path finalized replies in hidden tabs; stop lagging sidebar spinners from blocking already-finalized on-screen replies; add `MutationObserver`-driven instant retries for background-chat spinners and tighten settle delays.
- **Chat Switch Scroll Pinning**: Preserve bottom scroll pinning across post-route height changes in `MessageTimestamps`, `AutoCollapse`, and `ConnectorIcons` so switching back to a chat scrolled to the bottom no longer jumps upward.

## 0.2.158

- **ResponseMenuCleaner**: Prevented `<gem-menu>` from self-closing on first click when the initially focused/active native row (such as `Listen`) is hidden by transferring focus to the first remaining visible menu row before applying `display: none`; also matched `.cdk-overlay-popover` wrappers in synchronous overlay detection.
- **ConnectorIcons**: Transformed `@connector` mentions and native connector chips synchronously when `<user-query>` bubbles mount or expand (`luminous-expanded`) with a re-entrancy guard, preventing a delayed 180ms height shrink from triggering Gemini's `ResizeObserver` and immediately re-collapsing expanded user messages.
- **MessageTimestamps**: Suppressed end timestamps while `isModelInProgress()` is true, removed un-debounced instant end-stamping on transient `!isGenerating()` flickers during thinking/tool calls, and allowed later real completion timestamps to supersede any earlier end stamp.

## 0.2.157 (2026-12-15)
- **Menus, ResponseMenuCleaner, SettingsMenuCleaner, BetterMentions & BetterSidebar**: Eliminated first-frame popup jitter across all overlay menus by processing newly mounted overlay panels synchronously before first paint (replacing 0x0-failing `isVisible` gates with `isMenuPanelOpen`, adding synchronous mount observers in `menus`/`betterMentions`/`betterSidebar`, and preserving `.ggpp-rmc-moved-item` across `data-visible` toggles).
- **MessageTimestamps**: Persisted and reconciled background chat completion end timestamps on `gemini:response-elsewhere` so chats finished in the background retain their `start - end` range and duration badge.
- **ResponseTimer**: Prioritized original wall-clock `lastFinished.startAt` over gap-subtracting `reactivatedElapsed` on multi-step reactivations, and automatically reconciled >65s duration drift against `MessageTimestamps`'s `data-ggpp-duration-ms` so the duration pill always matches the `HH:MM - HH:MM` range above it.

## 0.2.156 (2026-12-15)
- **ResponseTimer & MessageTimestamps**: Show elapsed duration badges on **all** replies in a conversation instead of only the latest turn; stops pruning earlier turns' completed badges, restores saved durations across every response, and backfills historical replies from MessageTimestamps start/end ranges (`data-ggpp-duration-ms`), plus adds `.response-container-header` as a fallback anchor for non-thinking replies.

## 0.2.155 (2026-12-15)
- **Menus & ResponseMenuCleaner**: Fixed divider placement in the response overflow (`...`) menu so the separator always sits directly above the bottom `Used <model> model` footer (and below moved `Good response` / `Star` items) regardless of plugin execution order.

## 0.2.154 (2026-12-15)
- **Menus & ResponseMenuCleaner**: Fixed missing bottom model footer (`Used <model> model`) in the response overflow (`...`) menu when moved Like/Star items were injected first; `menus` now ignores `.ggpp-rmc-moved-item` when checking whether it already populated the menu.
- **ResponseMenuCleaner**: Replaced boolean Like/Star move toggles with 3-way options (`Move to More (…) menu`, `Hide completely`, `Keep inline`) so inline Like and Star buttons can also be hidden directly without adding them to the `...` menu.
- **AutoConnectors & BetterQueue**: Moved AutoConnectors capture listeners to `document` (running strictly after BetterQueue's `window` capture), gated on `e.defaultPrevented` instead of unconditionally bailing while `gemini.isGenerating()`, so live-steer / generating sends still prepend auto-connectors; also passed empty `existingChips` when BetterQueue drains queued messages.

## 0.2.153 (2026-12-15)

- **BetterQueue**: Added `Send countdown when reply finishes` toggle (enabled by default) so countdown-scheduled queued messages send immediately if the current chat's reply finishes before the timer expires.
- **UI Microcopy Cleanup**: Streamlined remaining verbose plugin/setting descriptions and removed internal `RPC` / whitelist jargon from UsageDisplay diagnostics.

## 0.2.152 (2026-12-15)

- **UsageDisplay**: Streamlined verbose, developer-jargon microcopy in the Gemini usage modal and tooltip (`todayBaselineExplain`, `modalNoLive`, `hoverWaiting`, `statsEmptyHint`) to concise single-sentence user-facing descriptions without internal RPC or hardcoded-timezone implementation details.

## 0.2.151 (2026-12-15)

- **ResponseMenuCleaner**: Preserve cloned native Luminous Symbols `<gem-icon>` / `<mat-icon>` glyphs (`thumb_up` / `star`, with native filled active state) instead of oversized Lucide SVGs so `Good response` and `Star` match native response menu icons pixel-for-pixel.
- **Native Overlay Pre-Paint Alignment & Sync**: Eliminate first-frame menu flicker and height/position jumps across `BetterModeSelect` (also guard CDK style attribute mutations), `ResponseMenuCleaner`, `SettingsMenuCleaner`, and `Menus` by syncing overlay menus synchronously in the `MutationObserver` microtask before Frame 0 paint, and optically sizing fallback menu SVGs to `18px` (`stroke-width: 1.7`).

## 0.2.150 (2026-12-15)

- **BetterModeSelect Zero-Jump Popup Positioning (`betterModeSelect`)**: Cloak the model picker `.cdk-overlay-pane` before alignment (`data-ggpp-ms-aligned="1"`) and run centered positioning synchronously in a `MutationObserver` microtask before first paint, eliminating the initial left-position flash and rightward jump.

## 0.2.149 (2026-12-15)

- **AutoConnectors Paused Badge Polish (`autoConnectors`)**: Remove strikethrough from the connector count number when AutoConnectors is paused, keeping only the clean diagonal slash on the plug icon and subtle muted opacity.

## 0.2.148 (2026-12-15)

- **BetterModeSelect Centered Popup Alignment (`betterModeSelect`)**: Center the model picker popup horizontally on the model trigger button (with viewport edge clamping and an 8px vertical gap above/below the button) so the compact menu no longer shifts far to the left or overlaps the composer pill.

## 0.2.147 (2026-12-15)

- **BetterQueue & Gemini Generating Detection (`gemini`, `betterQueue`)**: Keep `gemini.isGenerating()` and `betterQueue`'s enqueue guard active when typing mid-reply causes Gemini's composer to swap `.send-button.stop` to `.send-button.has-input.submit` while the latest `model-response` is still streaming without `message-actions`, preventing queued messages from sending immediately.
- **ResponseMenuCleaner Native Alignment (`responseMenuCleaner`)**: Clone a native sibling menu item template (matching `menus`'s `paintNativeItem` structure, icon slot, padding, row height, typography, and hover state) for moved `Good response` and `Star` rows in the response `...` overflow menu.

# Changelog

## 0.2.146

- **ConnectorIcons & AutoConnectors**: Resolve connector icons from `BetterMentions` custom icon store first (supporting light/dark URLs, SVG adaptive tinting, emoji/presets, and live updates), hide native mention chip text in compact mode while preserving copy-paste, and display matching custom icons on the left of each option in the `Auto connectors for this chat` modal.
- **BetterModeSelect**: Collapse empty `div.trailing-container` slots and remove extra `gem-menu-item` right padding so the model picker popup genuinely shrinks its right-side whitespace.
- **CompactRightSidebar**: Fix `EXCLUDED_CONTROL_SEL` matching page-level `ggpp-*` classes on `<body>`/`<html>`, restoring compact icon conversion for `"Getting started"` and other right-sidebar toggle pills.
- **ResponseMenuCleaner (New Plugin)**: Hide unwanted options in Gemini's model-response `...` overflow menu (with orphan divider cleanup and custom labels) and move the inline Like and Star buttons into the overflow menu.

## 0.2.145

- **AutoConnectors**: Remove the redundant `Connectors` item from the sidebar conversation overflow (`⋮`) menu; keep configuration on the composer plug button.

## 0.2.144

- **ResponseNotification & Gemini**: Eliminate phantom alert chimes when switching chats by eagerly unlocking `AudioContext` on user gestures, aborting stale deferred `AudioContext.resume()` callbacks (>2s), deduplicating completion keys across active/away events, and suppressing brief route-mount spinner flickers.

## 0.2.143

- **BetterModeSelect**: Hide the model button's right-side expand/collapse chevron by default (`hideTriggerChevron`) and narrow excessive right-side whitespace in the model picker popup (`compactMenuWidth`).
- **BetterQueue & AutoConnectors**: Fix queued messages sending directly while Gemini is generating (yield to queue in `autoConnectors` and `customInstructions` when generating; intercept both `Enter` and Send button clicks in `betterQueue`), and add per-item custom countdown timers (`Alt+Enter` or clock button) that send immediately when due.
- **AutoConnectors**: Support right-clicking the plug trigger button to pause/resume automatic connector injection with a distinct paused visual state.
- **ConnectorIcons (New Plugin)**: Replace `@Connector` mention text (such as `@Mini Rdc`, `@Webcodex`, `@Google Drive`) with crisp inline icon badges while preserving copy-paste text.
- **Completion Notification**: Eliminate notification lag and chat-switch stalls by removing false-positive sidebar spinner matches, unblocking cross-chat away completion, observing in-place attribute mutations, deferring `wrapFetch` reply-end until stream EOF, and retrying suppressed notifications once a lagging spinner clears.

## 0.2.142
- Overlay & menu isolation audit:
  - BetterMentions: filter `scan()` by `isVisible(el)` and reject response overflow (`Export to Docs` / `Draft in Gmail` / `Report legal issue`), tools drawer (`.toolbox-drawer-menu` / `Deep Research` / `Canvas`), upload (`Upload files` / `Import code`), and mode picker menus even when `@` is in the editor.
  - Menus: skip `@`-mention popups, `.simplified-input-menu`, and `toolbox-drawer` so stale triggers (e.g. Settings gear) never inject GG++ items into unrelated menus.
  - SettingsMenuCleaner: check `isVisible(p)` during `scan()` and exclude upload/tools/mode-picker containers.
  - SkillBlocker: skip `#ggpp-layer`, composer (`input-container`/`.ql-editor`), and chat messages (`user-query`/`model-response`) so blocked names never hide GG++ settings or conversation content.

## 0.2.141
- BetterMentions: exclude Gemini's `+` upload menu (`.simplified-input-menu` / `Upload files` / `Add from Drive`) from mention popup detection so the connector loading hint and row enhancements only target the real `@` mention popup.

## 0.2.140
- BetterMentions: show a lightweight loading placeholder ("正在加载连接器…" / "Loading connectors…") while the `@` popup is mounted and waiting for connectors to load when other sections are hidden or collapsed, auto-clearing once items arrive or after 8s.

## 0.2.139 — 2026-12-15
- **BetterMentions**: Fix `@` popup keyboard navigation when filtering (`@query`), typing `@` mid-text, pressing arrow keys before debounced scan completes, or when pinned proxies rebuild; suppress native Material focus/selected pseudo-element double highlights.
- **ResponseNotification & Gemini**: Fix delayed completion notifications/chimes by avoiding `requestAnimationFrame` stalls in background tabs, checking completion immediately on `visibilitychange` and current-chat `net:stream-end`, resuming suspended `AudioContext`, and notifying on `gemini:response-elsewhere`.

## v0.2.138 (2026-12-15)

- **BetterMentions**: Import missing `isVisible` helper in `betterMentions/index.ts` so `ArrowDown`/`ArrowUp`/`Home`/`End` keyboard navigation skips hidden, collapsed, and moved-to-top items without throwing `ReferenceError`.
- **AutoConnectors & CustomInstructions**: Listen on `window` capture (supporting `Enter`, `Cmd+Enter`, and `Ctrl+Enter`) and wait for Quill/Angular editor sync (`80ms`) after `setEditorText` before clicking Send so injected `@connector` prefixes are never dropped by a 0ms send race.
- **ChatBar**: Keep `.ggpp-chatbar` anchored inside the composer's trailing actions on narrow viewports instead of jumping up into the top page header when Gemini moves the model picker to the header.
- **SettingsMenuCleaner & EditMentions**: Fix `isSettingsMenuPanel` / `isMentionPopup` / `headerEl` call-site mismatches caught by TypeScript checks.

## 0.2.137 — 2026-12-14

- **BetterQueue + AutoConnectors**: Apply per-conversation `autoConnectors` when draining or immediately sending queued messages so follow-up messages sent via the queue always retain selected `@connector` mentions.

## 0.2.136 — 2026-12-14

- **AutoConnectors**: Separate injected `@connector` mentions from the user message with a newline (`\n`), and keep the composer plug button background transparent unless hovered.
- **Gemini core & SubagentPill**: Further exclude thinking-body prose (`.thoughts-content`, `.thought-content`, `.thinking-content`) and composer/queue containers from active-subagent text scanning so idle chats never falsely trigger generating spinners or BetterQueue queueing.

## 0.2.135 — 2026-12-14

- **Gemini core & SubagentPill**: Ignore `user-query`, `message-content`, `.markdown`, `.model-response-text`, `pre`, `code`, and `blockquote` when scanning for active subagent status text so chat prose mentioning running subagents never leaves `isGenerating()` stuck `true` or causes a permanent sidebar spinner.
- **AutoConnectors**: Simplify the composer button tooltip to a concise label (`Auto connectors` / `自动连接器`) without listing `@...` connector names.
- **BetterMentions & SettingsMenuCleaner**: Intercept `ArrowDown` / `ArrowUp` / `Home` / `End` keyboard navigation in the `@` mention popup and Settings menu to automatically skip hidden, collapsed, and moved-to-top items.

## 0.2.134 — 2026-12-15

- **autoConnectors**: Move connector button into the composer toolbar immediately to the left of the usage ring (`chatBar` order `0` before `usageDisplay` order `1`) and replace the puzzle icon with a plug (`I.plug`) icon.
- **gemini / completion listeners**: Prevent premature completion toasts, sound/browser notifications, sidebar done dots, favicon changes, timer freezes, and auto-retries when only a subset of subagents finish or during the subagent-to-final-reply handoff window (detect partial-completion progress, active subagent spinners, multi-turn running subagents, and sidebar spinners; extend handoff settle grace to 2.5s; harden `completeToast`, `responseNotification`, `chatListStatus`, `chatStateFavicons`, `responseTimer`, and `autoRetry`).
- **compactRightSidebar**: Strictly exclude Gemini top-bar `Computer` / 电脑 buttons from being collapsed into a duplicate right-sidebar icon.
- **subagentPill**: Scan backwards across earlier turns in the same conversation so sending a follow-up message while prior subagents are still running never hides the floating pill.

## 0.2.133 — 2026-12-15

- **autoConnectors**: Move connector toggle button outside the left edge of the rounded input box (instead of inside `.leading-actions-wrapper`) and fix stray `"false"` text rendering when 0 connectors are selected.
- **subagentPill**: Align the floating pill strictly with the left edge of the rounded input box via live container offset syncing.
- **chatListStatus**: Match sidebar completed blue dot color to Gemini native `#3186ff`.

## 0.2.132 — 2026-12-15

- **BetterQueue Multi-Item Reliability & Manual-Stop Pause (`betterQueue`)**:
  - Extracted and hardened native quote detection/clearing (`quoteHelper.ts`) and quote persistence (`store.ts`) so multi-item queues preserve native quotes across outer sibling bars, edits, and consecutive sends without losing or leaking quotes.
  - Added a deduplicated, bounded-retry auto-send scheduler (`autoSendHelper.ts`) wired to `gemini:response-end`, `gemini:generating`, `sendItem` completion, and `gemini:route` so multi-item queues reliably auto-drain without stalling.
  - Added immediate manual-stop pause detection (`stopPauseHelper.ts`) on capture-phase `pointerdown` + `click` so clicking Stop immediately pauses the queue and cancels pending auto-send timers (never suppressed by `internalStopUntil` for trusted user clicks).
- **SubagentPill Left Alignment, Bot Icon & Compact Toggle (`subagentPill`)**: Left-aligned the floating pill with the composer, replaced the icon with a Lucide `bot` subagent icon, and added click-to-toggle between the compact capsule (e.g. `3 subagents`) and full running status.

## 0.2.131 — 2026-12-15

- **Left-Side AutoConnectors Button (`autoConnectors`)**: Moved the per-conversation AutoConnectors button to the left side of the composer inside `.leading-actions-wrapper` (next to the `+` button) instead of the right-side toolbar.

## 0.2.130 — 2026-12-15

- **Hide "Answer now" Button (`hideAnswerNow`)**: Added a default-on plugin that hides Gemini's floating "Answer now" / "立即回复" button above the composer while thinking.
- **Per-Conversation Auto Connectors (`autoConnectors`)**: Added a default-on plugin that lets you select one or more `@connectors` for the current conversation (from the composer toolbar button or conversation `⋮` menu, with passive auto-discovery from `@` popups/chips plus manual entry) and automatically includes missing `@connector` mentions whenever you send a message in that conversation.

## 0.2.129 — 2026-12-15

- **Clean In-Progress Message Timestamp (`messageTimestamps`)**: Show only the start time (e.g. `11:16`) while a reply is still generating instead of appending a trailing ` - …` placeholder; switch to the full `start - end` range once the reply finishes.

## 0.2.128 — 2026-12-15

- **Subagent Status Pill (`subagentPill`)**: Added a default-on pill button above the composer showing the live count of running subagents (supporting English/Chinese and partial-completion counts like `1/2 subagents running`), with smooth scroll-to-status on click and automatic hiding when idle.
- **Subagent Partial-Completion Status Detection (`gemini`, `chatListStatus`, `chatStateFavicons`)**: Expanded `SUBAGENT_RUNNING_RE` to recognize English/Chinese partial-completion counters (e.g. `1 of 2 subagents running`, `1/2 个子代理正在运行`, excluding `0`) and scanned all `model-response` / `.conversation-container` scopes from the latest real non-empty `user-query` onward so synthetic continuation responses no longer clear the running indicator.
- **Latest-Only Response Timer (`responseTimer`)**: Prune older timer badges on send, start, attach, finish, and restore so only the reply corresponding to the latest user message retains a timer badge.
- **Sidebar Status Dot Alignment (`chatListStatus`)**: Hide inactive trailing menu buttons with `display: none !important` when not hovered or focused so the `.ggpp-cls` status dot aligns flush with the spinner column.

## 0.2.127 — 2026-12-14

- **Plugin consolidation (`BetterComposer`)**: Merged `ComposerBottomOffset`, `ComposerOpacity`, `HideBlueBackground`, and `HideGlowShadow` into a single live-updating **BetterComposer** plugin (`bottomScale`, `opacity`, `blur`, `hideBlueBackground`, `hideGlowShadow`) with one-time automatic migration of existing user settings.

## 0.2.126 — 2026-12-14

- **MessageTimestamps**: Upgraded model reply timestamps to display a start–end time range (e.g., `20:32 - 20:33`, `20:32 - …` while generating, with smart cross-day date formatting and single-timestamp fallback for historical replies).

## 0.2.125 — 2026-12-14

- **BetterSidebar (`betterSidebar`)**: Merged `SidebarMore` into `BetterSidebar` with an opt-in `foldShortcuts` master toggle (`default: false`), `hideNewChat` toggle, and one-time automatic migration (`migrateSidebarMoreToBetterSidebar`) preserving existing enabled `SidebarMore` configurations.

## 0.2.124 - 2026-12-14

- **Keep Reply Action Bars Visible Across LR26 `.hide-action-bar` (`messageStars`, `responseModel`, `responseTimer`)**: Override Gemini LR26's `.message-actions-hover-boundary .hide-action-bar { opacity: 0 }` on `model-response message-actions` so reply action toolbars (Good/Bad response, Copy, More `…`, GG++ Star button, and `ResponseModel` inline badge) stay visible on desktop viewports (`> 768px`) instead of vanishing on earlier replies or whenever a newer turn is streaming or interrupted; and tightly scope `ResponseTimer`'s narrow-screen `:has(> .ggpp-response-timer)` rule to thinking/response header hosts.

## 0.2.123 - 2026-12-14

- **Complete Narrow-Viewport Polish (`betterNavigator`, `chatBar`, `compactRightSidebar`, `messageStars`, `editMentions`, `responseTimer`)**: Anchor `BetterNavigator` to `scroller.clientWidth` (sitting cleanly inside non-overlay vertical scrollbars without stealing scrollbar thumb clicks), slim the compact rail to `0.875rem` (`14px`) with loop-free `hiddenByViewport` resize recovery so it clears user bubbles, star buttons, and reply text; collapse `ChatBar` text labels to icon-only below `560px` while shrinking `ChatBar` (`30px`), `MessageStars` (`30px`), and `CompactRightSidebar` (`32px`) top-bar buttons and clamping `.ggpp-stars-list` horizontally; fix `EditMentions`'s JS horizontal clamping (`popup.offsetWidth` + `6px`/`12px` viewport margin, removing the stale `Math.max(260, ...)` floor); and reserve right-rail clearance + thinking-button `max-width` truncation for `ResponseTimer` below `840px` so long thinking summaries never push the timer badge into the navigator rail.

## 0.2.122 - 2026-12-14

- **Fix Modal Close `×` Button Blocked by Duplicate USPP Overlay (`settings`, `ui`, `gemini`)**: Implement real `settingsHost.isOpen()` (backed by `settingsUI.isOpen()` and `#ggpp-layer .ggpp-settings`) so Userscript++ no longer spawns a duplicate `.uspp-ggpp-overlay` inside `<uspp-ggpp-root>` 800ms after `openSettings()` on top of GG++'s modal; exempt `<uspp-ggpp-root>` targets from `ui.modal`'s outside-pointer blocker so any framework overlay remains clickable; and add `type="button"` + `hideTip(true)` on modal close.
- **Narrow-Viewport Layout Fixes (`betterNavigator`, `editMentions`, `chatBar`)**: Switch `BetterNavigator` to a sleek compact `1.125rem` edge rail (`ggpp-nav-compact`) whenever the chat scroller is `<= 840px` or right gutter is `< 52px` (and auto-hide below `360px`) so the timeline no longer overlaps message text or star buttons; replace `EditMentions`'s `clamp(260px, 340px, calc(100vw - 24px))` with `min(340px, calc(100vw - 24px))` so ultra-narrow viewports never overflow; and compact `ChatBar` buttons (`32×32`) below `560px` to preserve top-bar title room.

## 0.2.121 - 2026-12-14

- **New plugin: HideGlowShadow (`hideGlowShadow`)**: Hide Gemini's dark zero-state ambient bloom shadow layer (`chat-window.show-lm-background > div.lm-glow::after`, which paints `var(--bard-color-lm-glow-bloom)` — `rgb(0, 0, 0)` at `opacity: 0.5` in dark mode — through the bottom half of `glow_mask.svg` behind the greeting and composer), stopping its bloom animation without altering host layout, `::before`, composer inputs, or voice controls.

## 0.2.120 - 2026-12-14

- **EditMentions Post-Completion Close & Inline CJK Trigger Polish (`editMentions`)**: Keep the `@` popup closed immediately after completing an `@Connector ` selection (preventing Quill's post-insertion `input`/`selectionchange` events from re-opening the popup on the trailing space while re-enabling if the user backspaces into the mention or types a new `@`); only match trailing-space queries when a multi-word option actually continues after the space (e.g. `@Tabbit ` -> `Tabbit MCP`) and auto-close when typing prose after `@mention `; and allow triggering `@` directly after CJK characters without a space (e.g. `请用@Webcodex`) while still ignoring email addresses (`user@example.com`).

## 0.2.119 - 2026-12-14

- **EditMentions & Gemini Adapter Main-Composer Isolation Fix (`editMentions`, `gemini`, `autoConnectConnector`)**: Exclude `<rich-textarea class="edit-rich-textarea">` inside `<user-query>` / `<user-query-content>` from `SEL.editor` and `gemini.editor()` so sent-message Quill edit boxes mounted above `<input-container>` in DOM order are never mistaken for the bottom main composer (fixing the self-rejection collision where `EditMentions` ignored the edit box, while preventing other composer plugins from hijacking message edits); support both Gemini's `enable-rich-query-formatting` `<rich-textarea class="edit-rich-textarea"> .ql-editor[contenteditable="true"]` (excluding `.ql-clipboard`) and fallback `<textarea matInput>` edit inputs; normalize Quill `\u00a0` (`&nbsp;`) spaces, anchor the popup to the non-collapsed `@query` `Range` rect in Firefox, preserve keyboard highlight across `selectionchange`, verify Quill `execCommand("insertText")` mutations so Angular's `Update` button enables immediately, and seed connectors from `AutoConnectConnector` + rendered chat `@mention` chips + silent main-composer sync.

## 0.2.117 - 2026-12-14

- **New plugin: EditMentions (`editMentions`)**: Support typing `@` while editing a sent user message to pop up a Gemini-native mention picker with connectors and styles, keyboard navigation (`↑`/`↓`/`Enter`/`Tab`/`Esc`), automatic sync from the main composer's `@` menu, and full inheritance of `BetterMentions` pinned order, custom icons, hidden items, and hidden categories.

## 0.2.116 - 2026-12-14

- **BetterMentions Complete Hide Coverage (`betterMentions`)**: Allow hiding fixed-footer action rows (such as `View all connectors` / `查看所有连接器`) via a hover hide button while keeping them non-pinnable and non-reorderable; add the missing hover hide button to `Pinned` group proxy rows (`pinMode: "top"`); generalize whole-category hiding (`hiddenSections`) to every section header (`Connectors`, `Skills`, `Styles`, etc.) with one-click recovery in `Show` and `Restore all`; and automatically collapse section headers when every row inside them has been hidden.

## 0.2.115 - 2026-12-14

- **BetterMentions Hide Entire `Styles` Category (`betterMentions`)**: Add a `hideStylesSection` setting (and a hover hide button directly on the `Styles` section header in the `@` mention popup) to hide the entire `Styles` category—header, all style items, empty wrappers, and orphaned dividers—with one-click recovery from the popup's `Show` revealed section and `Restore all` button.

## 0.2.114 - 2026-12-13

- **BetterMentions Upgraded Icon Picker UI/UX (`betterMentions`)**: Redesign the `@` mention icon picker modal inspired by `Template_shortcuts.js`—introducing bilingual (`zh`/`en`) segmented tabs (`Image URL` / `Built-in` / `Emoji`), auto-resizing icon URL `<textarea>` fields paired with debounced `40×40` live preview boxes (with CSP-safe external image prefetch caching), optional dark-mode icon URL with live dark preview, conditional **SVG adaptive processing** toggle with tooltip hint (auto-inverting monochrome SVGs in dark mode when no dark icon URL is set), a collapsible preset + user-saved **Icon library** with `+ Add to library`, click-to-apply, and long-press-to-remove, plus quick-pick Emoji buttons and a unified Save/Cancel/Reset footer.

## 0.2.113 - 2026-12-13

- **Modal & Overlay Click-Through / Input-Leak Isolation (`ui`, `betterMentions`, `menus`, `betterQueue`, `settingsMenuCleaner`)**: Add full event and focus isolation to `ui.modal` (`modalIsolation.ts`)—suppressing outside `.ql-editor` `focusout`/`blur` when focus enters a modal, isolating text-input and backdrop pointer/click events from `document`-capture outside-click dispatchers (Angular CDK), stopping bubble-phase pointer/keyboard/IME/paste/focus events on `.ggpp-backdrop`, blocking outside keyboard/input/paste events while a modal is open so typing never leaks into Gemini's composer, focusing the modal on open (`tabindex="-1"`), and restoring focus on close; isolate `ui.menu`, `ui.toast`, and `menus` native flyout overlays; guard `BetterMentions` `onDefaultKeyDown`/`onWindowClickCapture`, `SettingsMenuCleaner` `onWindowClickCapture`, and `BetterQueue` `paste`/`drop`/`change` listeners against `#ggpp-layer` modals; and add `Enter`-to-apply + `className: "ggpp-bm-modal"` in `openIconPicker`.
- **External Icon HTTP 403 Anti-Hotlink Retry & WAF Favicon Fallback (`externalImage`)**: Retry HTTP 401/403/406/429/503 external icon fetches with browser cookies and same-origin `Referer`/`Origin` headers for anti-hotlink CDNs/WAFs, and fall back to Google's first-party favicon service (`www.google.com/s2/favicons`) when a WAF-blocked site icon URL (such as `apple-touch-icon.png` or `favicon.ico`) still returns 403.

## 0.2.112 - 2026-12-13

- **BetterMentions Live Re-Scan Fix (`betterMentions`)**: Replace the overly broad `[class*='ggpp-']` self-exclusion in `isMentionPopup` and `findItemIconSlot` with exact GG++-owned selectors (`[data-ggpp-own]`, `.ggpp-menu`, `.ggpp-modal`, `.ggpp-bm-icon`, etc.) so adding `.ggpp-bm-has-footer` to an open `@` popup (or `.ggpp-bm-native-hidden` / `.ggpp-bm-slot-replaced` to a native icon slot) no longer causes subsequent `scan()` calls to ignore the open popup—Pin, reorder, hide, and icon edits now update immediately in place without reopening the menu.

## 0.2.111 - 2026-12-13

- **BetterMentions Swatch Colors & `dom.ts` String-Style Support (`betterMentions`, `dom`)**: Pass `{ backgroundColor: c }` to `.ggpp-bm-swatch` buttons (and teach `h()`/`applyProps` in `src/lib/dom.ts` to assign `style.cssText` when given a string) so preset color swatches render their actual colors instead of default button gray.
- **CSP-Safe External Image URLs (`betterMentions`, `customSidebarIdentity`)**: Fetch third-party `https://`/`http://` icon and avatar URLs (such as `raw.githubusercontent.com`) via `GM.xmlHttpRequest`, sniff/validate image bytes, downscale raster icons to compact `data:image/png;base64,...` URIs allowed by `gemini.google.com`'s strict `img-src` CSP, raise `sanitizeIconUrl`'s `data:image/` cap to 128 KB, and automatically inline previously saved external mention icon URLs.
- **RecentTopics Official Gemini Sparkle Icon (`recentTopics`)**: Replace the clipped Unicode `✦` text glyph in `New chat` / empty preview cards with Google's official 4-color Gemini sparkle icon (`gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_...png`).
- **Locale-Adaptive Timestamps & Usage History Dates (`messageTimestamps`, `usageDisplay`)**: Format dated message timestamps using the active Gemini UI language (`<html lang>`, falling back to `navigator.language`) instead of always defaulting to the OS/browser locale, and adapt `UsageDisplay` history day labels to Chinese/English UI language.

## 0.2.110 - 2026-12-13

- **BetterMentions & SettingsMenuCleaner Nested-Button Click Fix (`betterMentions`, `settingsMenuCleaner`)**: Render inline row action buttons (Pin, Move up/down, Custom icon, Hide) as `<span role="button" tabindex="0">` instead of nested `<button>` elements inside Gemini's native `<button>` menu rows (which broke click dispatch in Firefox/Gecko), trigger actions immediately on primary `pointerdown` with capture-phase trailing-click suppression so underlying menu rows never misfire, and run synchronous `scan()` on state updates.

## 0.2.109 - 2026-12-13

- **Startup Migration for Disabled `CustomGreeting` & Legacy List Serialization (`migrate`)**: Run `restoreLegacyGreetingDefaults()` at startup so untouched persisted legacy greeting defaults are restored even when `CustomGreeting` is disabled, serialize `ggList` values consistently in legacy settings fallback migration, and clean up remaining legacy greeting text fixtures.

## 0.2.108 - 2026-12-13

- **CustomGreeting Default Phrases (`customGreeting`)**: Restore the original 3 default home greeting phrases (`Ask not what your country can do for you — ask what you can do for your country.`, `It always seems impossible until it is done.`, `The best way to predict the future is to create it.`) and automatically migrate untouched legacy overwritten defaults on startup without affecting customized user phrases.

## 0.2.107 - 2026-12-13

- **Sidenav GG++ Launcher Version Tooltip (`settings`)**: Include the live GG++ version number (`GG++ v0.2.107`) in the bottom-left sidenav launcher button's hover tooltip and `aria-label`.
- **BetterMentions Resilient First-Connector Default Selection (`betterMentions`)**: Replace immediate `pointerover` clearing with `pointermove` (`>= 4px` movement delta) so a stationary cursor resting inside the `@` popup area never wipes the default connector highlight on open; promote default selection to the first visible connector when `Connectors` mounts asynchronously after `Skills`; and treat `defaultSelectFirstConnector` as enabled unless explicitly set to `false`.

## 0.2.106 - 2026-12-13

- **BetterMentions Deep Divider & Empty Wrapper Cleanup (`betterMentions`)**: Collapse native wrapper containers whose only mention rows are hidden/collapsed (e.g. folded `Styles` list/footer wrappers), detect wrapped/visual-rule dividers (`<= 4px` border/bg rules and divider-only wrappers) bottom-up across all popup ancestor containers, and trim excess bottom padding right above `.ggpp-bm-hidden-bar`.

## 0.2.105 - 2026-12-13

- **BetterMentions Default-Select First Connector (`betterMentions`)**: Highlight the first visible non-footer connector (e.g. `Webcodex`) automatically when the `@` mention popup opens (`defaultSelectFirstConnector`, enabled by default), syncing native hover/active state and allowing immediate `Enter`/`Tab` confirmation while cleanly yielding to `ArrowUp`/`ArrowDown`/`Escape`, mouse hover, or `@query` filtering.
- **BetterMentions & SettingsMenuCleaner Orphaned Divider & Blank-Band Cleanup (`betterMentions`, `settingsMenuCleaner`)**: Hide orphaned native dividers (`<mat-divider>`, `<hr>`, `[role="separator"]`) that become leading, consecutive, or trailing right above the GG++ footer / empty collapsed `Styles` section, eliminating the double horizontal line and blank vertical gap between `> Styles` and the `N hidden | Show | Restore all` bar.

## 0.2.104 - 2026-12-13

- **SettingsMenuCleaner & BetterMentions Hover-Only Controls (`settingsMenuCleaner`, `betterMentions`)**: Replace `.ggpp-smc-row:focus-within > .ggpp-smc-hide-btn` with `.ggpp-smc-hide-btn:focus-visible` (and scope `BetterMentions` focus reveal to `.ggpp-bm-actions:focus-within`) so Angular CDK's automatic initial focus on the first menu item (`Usage limits`, etc.) when opening a popup no longer immediately displays the hide icon or hover toolbar without hovering.
- **BetterMentions & SettingsMenuCleaner Bottom-Revealed Hidden Section & Reliable `Hide again` (`betterMentions`, `settingsMenuCleaner`)**: Intercept `pointerdown` + `mousedown` on the hidden-items footer bar and its buttons, update `Show` / `Hide again` and hidden counts in-place with synchronous `scan()` so `Hide again` always responds immediately; and render revealed hidden items in a dedicated bottom section (`.ggpp-bm-revealed-group` / `.ggpp-smc-revealed-group`) right above the footer bar with one-click unhide buttons instead of revealing them at the top and shifting active items.

## 0.2.103 - 2026-12-13

- **BetterMentions Popup Scoping & Cross-Menu Audit (`betterMentions`, `settingsMenuCleaner`)**: Reject Gemini's Settings menu (`.desktop-settings-menu`, `.ggpp-native-item`, and Settings-specific labels like `Usage limits`, `Manage subscription`, `Personal Intelligence`, `Data & privacy`, `Preferences`, `Keyboard shortcuts`), model picker, sidebar `More` (`overflow-menu-item`), and conversation 3-dot menus unconditionally in `isMentionPopup()` even when `@` is in the composer; tighten `editorHasAt` to active trailing `@query` tokens only (preventing earlier `@Webcodex` mentions in the draft from hijacking unrelated menus); and exclude mention popups in `isSettingsMenuPanel()`.
- **BetterMentions Styles Re-Scan Collapse Fix (`betterMentions`)**: Add `extractSectionHeaderText()` (ignoring `.ggpp-bm-sec-caret`, `.ggpp-bm-sec-count`, and other `ggpp-*` children, plus caching `dataset.ggppBmSectionLabel`) and use it in `isSectionHeaderElement()` / `collectPopupSections()`, fixing the root cause where injecting the count badge (`8`) turned `"Styles"` into `"Styles8"` on the next scan and immediately unfolded all Style rows while leaving `> Styles 8` visually collapsed.
- **MessageTimestamps Repeated-Prompt & Rapid-Follow-Up Fix (`messageTimestamps`)**: Replace raw `hasStoredStamp()` checks with chronologically verified `hasValidStamp()` (`pendingStamps.has(el) || verifiedStampOf(el, msgs) !== undefined`) so a stale fallback hash from an earlier identical prompt (e.g. repeated prompts in a virtualized chat) never blocks stamping the newly sent prompt or its paired reply; add `persistFallbackTimestamp()` to allocate the next free `#occ` slot (`#1..#15`) when the base fallback key belongs to an older turn; and snapshot `lastUserElAtSend` on `onSend()` so `reconcileInflight()` never clears `__inflight_u__` before the new `<user-query>` mounts.

## 0.2.102 - 2026-12-13

- **BetterMentions Styles Collapse & Resting Pin Specificity (`betterMentions`)**: Enforce inline `display: none !important` + `hidden` on collapsed/hidden/moved-to-top rows (cleaned up when expanded or disabled) so Angular Material's `display: flex !important` rules can never keep `Styles` items visible when `> Styles` is folded; also harden `.ggpp-bm-actions.ggpp-bm-has-pin` with `!important` on transparent unboxed resting styles.
- **GG++ Settings Flyout Blank-Pill Fix (`menus`, `settingsMenuCleaner`)**: Strip `.ggpp-smc-hidden` / `.ggpp-smc-row` / `.ggpp-smc-has-trail` / `.ggpp-smc-hide-btn` and prefer non-hidden native templates in `paintNativeItem()` / `fill()`, and scope `.ggpp-smc-hidden:not(.ggpp-native-item)` so hiding native submenu triggers (`Theme`, `Help`, `Location`, etc.) via `SettingsMenuCleaner` never hides cloned items inside the `GG++ >` flyout submenu.
- **MessageTimestamps Appended-Tail & Fast-Reply Catch-Up (`messageTimestamps`)**: Track `lastKnownBottomUserEl` per conversation so a genuinely newly appended bottom `<user-query>` after route settle (`>2.5s`) is immediately stamped even if `onSend()` was missed (e.g. Steer / IME / custom send) and `isGenerating()` hasn't flipped yet (or already finished a fast ~1s reply), and record `lastSendActivityAt` on both `gemini:response-start` and appended-bottom-user detection so the paired `<model-response>` is also guaranteed to stamp.
- **AutoConnectConnector Auto-Discovery (`autoConnectConnector`)**: Passively harvest available connectors from Gemini's `@` mention popup (`Connectors` / `Extensions` section) and conversation `@mention` chips, persist the discovered list, and show a **Detected connectors** quick-toggle chip panel with **Scan connectors** (auto-probes `@` when composer is empty) and **Add all** actions directly inside `AutoConnectConnector` settings.

## 0.2.101 - 2026-12-13

- **BetterMentions & SettingsMenuCleaner Native Visual Alignment (`betterMentions`, `settingsMenuCleaner`)**: Align `BetterMentions`'s resting pinned indicator with Gemini's native pinned conversation icon (unboxed transparent background, no border/shadow, muted `var(--ggpp-fg-2)` `16px` pushpin aligned on the right, expanding into the hover toolbar only on row hover/focus and isolating `.ggpp-bm-pin-btn` so active custom-icon/hide states never leak at rest); fix `applyRowIcon()` for void/replaced/SVG/icon leaf slots (`<img>`, `<svg>`, `<mat-icon>`, `<gem-icon>`, `<canvas>`) by hiding the native leaf node (`.ggpp-bm-native-hidden`) and inserting the replacement icon as a preceding sibling (`slot.before(iconEl)`) plus binding a one-time `error` listener on native `<img>` slots so broken/empty connector square boxes (e.g. `Webcodex`) are reliably replaced; and align `SettingsMenuCleaner`'s `.ggpp-smc-hide-btn` to a clean borderless circular native-style icon button.
- **MessageTimestamps Latest / Steer Turn Stamping (`messageTimestamps`)**: Guard `reconcileInflight()` with `shouldClearInflightOnExistingStamp()` so a `relabel()` tick firing before the newly sent `<user-query>` / `<model-response>` mounts no longer wipes `__inflight_u__` / `__inflight_m__` against the previous turn's existing stamp; add `reconcileLiveTail()` inside `relabel()` and trigger `scheduleRelabel()` on `gemini:response-start` so newly sent, steered, or streaming turns always receive their timestamps immediately even if the initial DOM mount callback missed `isGenerating()`.

## 0.2.100 - 2026-12-13

- **BetterMentions (`betterMentions`)**: Collapse the `Styles` section in Gemini's `@` mention popup by default (`collapseStylesByDefault: true`), turning the `Styles` header into a click-to-toggle fold header with item count badge and automatically expanding it whenever filtering with `@<query>`.

## 0.2.99 - 2026-12-13

- **BetterMentions & SettingsMenuCleaner Stability (`betterMentions`, `settingsMenuCleaner`)**: Ignore `.ggpp-bm-icon` inside `isMissingIconSlot()` so auto-filled icons no longer oscillate in a 60fps add/remove jitter loop; diff `.ggpp-bm-actions`, `.ggpp-bm-pinned-group`, `.ggpp-bm-hidden-bar`, `.ggpp-smc-hide-btn`, and `.ggpp-smc-footer` by signature instead of tearing them down on every `MutationObserver` tick (and ignore Material `.mat-ripple-element` noise), fixing unresponsive Pin / Hide clicks.
- **BetterQueue Native Quote & Steer Draft Preservation (`betterQueue`, `gemini`)**: Preserve `> ` prefixes on Quill `<blockquote>` nodes in `extractEditorText()`; capture Gemini's native composer quote pill (`↳ ...`) into queued items (`Item.quote`), display a compact ellipsized quote badge in the queue row, clear the native quote pill on queue, and pause `sendItem()` if the user's active draft holds a native quote; self-heal detached `slot`/`widthRef` and clamp tray `top` above the composer (`computeTrayTop`) when a native quote pill expands the composer upward; and wait asynchronously for Gemini to clear the editor before restoring the user's draft after Steer / normal sends so in-progress composer text is never swallowed.

## 0.2.98 - 2026-12-13

- **SettingsMenuCleaner (`settingsMenuCleaner`)**: New Declutter plugin for hiding unwanted entries in Gemini's bottom-left Settings popup (`Usage limits`, `Manage subscription`, `Personal Intelligence`, `Avatar`, `Gems`, `Theme`, `Task settings`, `Browser`, `Channels`, `Cart and orders`, `Media watermark`, `Developer Mode`, `Keyboard shortcuts`, `Import memory to Gemini`, `Your public links`, `Send feedback`, `Help`, `Location`, `Gemini History`, plus custom labels) via per-item switches or a one-click hover hide button, automatically collapsing empty section headings (`Preferences`, `Data & privacy`) while always protecting the `GG++` entry.

## 0.2.97 - 2026-12-13

- **BetterMentions (`betterMentions`)**: New Composer plugin for Gemini's `@` mention popup — supports pinning options (either at the top of each section or gathered into a dedicated **Pinned** group at the top via `pinMode`), drag-and-drop plus up/down reordering within sections (keeping system footer actions like `View all connectors` fixed at the bottom), hiding and restoring unused options from the popup footer, smart auto-generated icons for connectors that lack a native icon (replacing empty placeholder boxes with semantic SVG icons or monogram badges), and a custom icon picker supporting built-in SVG icons + color swatches, Emoji, or custom image URLs.

## 0.2.96 - 2026-12-13

- **Sidebar Status Dot Deduplication & Sync (`chatListStatus`, `gemini`)**: Detect Gemini's native unread/completed solid dot (`rowHasNativeDot`, `NATIVE_SIDEBAR_DOT_SEL`, trailing solid-dot geometry/pseudo-elements, and `:has(...)` CSS suppression) so GG++ no longer renders a duplicate dot alongside Gemini's native blue dot; change the fallback `.ggpp-cls[data-s="done"]::after` color from `--gem-sys-color--on-surface` (white in dark mode) to `--gem-sys-color--primary, #3b82f6`; re-run the 500ms native-chrome check whenever `status.size > 0` (covering `done` and `error` states, not only `live`); guard `gemini:response-elsewhere` and `syncActiveGenerating` against leaving stale `done` dots on the currently open visible chat; hide fallback `> .ggpp-cls` on hover/focus to prevent overlapping the row menu button; prevent trailing wrappers hosting `.ggpp-cls` from triggering self-detection blink loops; use `isShownStatus` consistently in `rowHasNativeFlag`; and exclude hidden or flag/unread icons from `rowShowsNativeSpinner`.

## 0.2.95 - 2026-12-13

- **Horizontal Scrollbar & Overflow Hardening (`betterNavigator`, `inputHistory`, `betterQueue`, `messageStars`, `menus`, `ui`, `settings`, `recentTopics`)**: Remove `.ggpp-nav-menu::after` from inside the scrolling `.ggpp-nav-menu` container (where `right: -0.75rem` inflated `scrollWidth` by 12px and forced a permanent horizontal scrollbar) and relocate the hover bridge to `.ggpp-nav-rail::before` (active only while hovered/focused/open); replace outer `outline: 2px solid` on `.ggpp-ih-row.ggpp-live` with `box-shadow: inset 0 0 0 2px`; switch vertical-only popups, menus, lists, and settings panes to `overflow-y: auto; overflow-x: hidden;`; and add `min-width: 0` to flex/grid rows and ellipsized labels (`.ggpp-nav-row span:last-child`, `.ggpp-q-row`, `.ggpp-ih-row`, `.ggpp-rt-title-text`).
- **BetterQueue Attachments & Send-Now Icon (`betterQueue`)**: Support queueing messages with local file/image attachments (including attachment-only messages) by capturing staged `File` objects from paste, drop, `<input type="file">`, and blob/data previews, clearing the composer on queue, showing a `📎` attachment badge in the queue row, and re-attaching files via `DataTransfer` when sending; also change the row **Send now** icon from a right arrow (`→`) to an upward arrow (`↑`).
- **Thinking Timestamp Alignment (`messageTimestamps`)**: Snap the model response timestamp anchor left edge back to the leading thinking spinner/header button when a response is actively thinking (`Thinking it through...`), eliminating the ~36px rightward indent relative to finished responses.

## 0.2.94 - 2026-12-13

- **Sidebar Scroll Fade Seam (`settings`)**: Extend Gemini's sticky `side-navigation-content` `.bottom-gradient` and `.top-gradient` overlays by `2px` (`bottom: -2px` / `top: -2px`, `height: 18px`) so fractional-DPR browsers (such as Firefox Nightly) no longer leak a 1px unmasked bright text sliver above `sidenav-mavatar-footer`.

## 0.2.93 - 2026-12-13

- **Sidenav Collapsed Detection (`gemini`, `settings`, `customSidebarIdentity`, `ui`)**: Stop treating `side-navigation-content.rail` as "collapsed" (Gemini desktop keeps `.rail` even when the sidebar is expanded). Track actual collapsed state via `ResizeObserver` (`data-ggpp-sidenav-collapsed="1"` when `0 < width <= 120`), restoring horizontal footer button layout and 40px launcher sizing when expanded, honoring custom `avatarSize` when expanded, and keeping expanded footer tooltips positioned `above` instead of colliding to the `right`.
- **Quill Editor Line-Break Fidelity (`gemini`, `betterQueue`, `inputHistory`, `customInstructions`)**: Extract `.ql-editor` text per paragraph block (`extractEditorText`) instead of Chromium's `innerText` (which inflates `<p><br></p>` empty lines into multiple extra newlines) and use the same reader inside `setEditorText` verification, preventing queued or restored messages from turning 1 blank line into 3–4 blank lines.

## 0.2.92 - 2026-12-13

- **Gemini Adapter**: Filter synthetic empty subagent-continuation `<user-query>` shells out of `gemini.messages()` and `gemini.title()` by default (with `{ includeSynthetic: true }` for `MessageTimestamps` ghost-stamp recovery and `gemini.hasUserPromptContent()` shared across plugins, automatically eliminating empty `## You` turns in `ExportChat` and blank prompt previews in `RecentTopics`); prevent `messageText(el, "user")` from falling back to unstripped chrome text on empty `<user-query>` nodes and strip hidden thoughts/icons/badges in off-screen `content-visibility: auto` `messageText(el, "model")`; remove the `gemini.sendButton()` fallback that returned Gemini's `.stop` button while generating; rebuild Quill `<p>` paragraphs in `setEditorText` when `execCommand` no-ops on non-empty or unfocused editors; keep `isGenerating()` active during Task/Agent live `Steer` swaps and subagent continuation container mounts; refresh `checkRoute()` in stream listeners and guard `/app` new-chat route adoption against known sidebar conversations; and block `.stop` clicks from triggering `onSend()`.
- **UI Layering, Hit-Testing & Event Targets (`ui`, `dom`, `chatBar`, `betterModeSelect`, `betterSidebar`, `menus`, `messageStars`, `autoCollapse`, `preferTask`, `skillBlocker`, `chatListStatus`, `settings`)**: Establish explicit `#ggpp-layer` stacking tiers (`z-index: 10` `.ggpp-q` < `20` `.ggpp-toasts` < `30` `.ggpp-backdrop` < `40` `.ggpp-menu` < `45` `.ggpp-native-flyout` < tooltips) with `ui.ensureLayer()` so modals and dropdown menus never render behind the queue tray; normalize `Text`-node `EventTarget`s (`eventElement`), `SVGAnimatedString` class lists (`classString`), and `contenteditable` descendants (`isEditable`); enforce `pointer-events: auto` on `all: unset` controls inside `input-container`, header, and message toolbars while disabling pointer interception on hidden `opacity: 0` sidebar bulk-select checkboxes; serialize `BetterModeSelect` silent picker probes; and add `Enter`/`Space` keyboard activation plus `(?:c_)?` conversation ID matching in `Menus` and `BetterSidebar`.
- **CustomInstructions, BetterQueue, AutoRetry, InputHistory, ResponseTimer & BetterNavigator**: Replace `CustomInstructions`'s fixed `60ms` `setTimeout` before `gemini.send()` with async `isActionableSendButton` polling, draft restoration on timeout, and a `customInstructions` service consumed cleanly by `BetterQueue`; harden `BetterQueue` against `pointercancel` drag-disarm races, mid-send `Enter` duplicate queueing, composer file attachments, stale `stoppedAt` re-pausing, `/app` -> `/app/<id>` mid-send promotion, queued `Send now` clicks while `sending`, and synthetic `<user-query>` false send acceptance; scope `AutoRetry` strictly to the latest failed turn (`isVisible` + `readableText` instead of document-wide `qa(RETRY).pop()`); queue multiple `InputHistory` captures and guard virtual-scroll/modal `Escape` races; unify `ResponseTimer` `hex:`/`t:`/`r:` keys without volatile virtual-scroll window indices and ignore `.stop` clicks; and reconcile `BetterNavigator` active message tracking, label caching, and two-way virtualized `Ctrl/⌘ + ↑/↓` scrolling.

## 0.2.91 - 2026-12-13

- **BetterQueue**: Expose a working **Send now** button on every queued message row even while Gemini is currently replying (replacing the `move(..., 0)` no-op that left row #1 completely unresponsive while generating, while keeping a separate **Move to top** reorder button for row #2+); support immediate mid-generation sending via Gemini's native Task/Agent Steer send button when available or cleanly stopping the active stream without pausing the queue before sending; detect prompt acceptance across virtualized 10-turn `infinite-scroller` windows (`hasQueueSendBeenAccepted`); and keep `.ggpp-q-row` non-draggable by default with `.ggpp-q button * { pointer-events: none; }` so HTML5 drag controllers in Firefox/Chromium never swallow button clicks.
- **Gemini Adapter**: Add `isActionableSendButton` to reject outer `gem-icon-button.stop` wrappers, `Stop` `aria-label`s, and `aria-disabled="true"` states in `gemini.send()` / `gemini.sendButton()` (returning `false` honestly when not clicked), and add a direct `InputEvent` fallback in `setEditorText` when `execCommand` silently no-ops.

## 0.2.90 - 2026-12-13

- **MessageTimestamps**: Fix `elementHasUserPromptContent` falsely matching Gemini's always-present empty `.file-preview-container` wrapper and `enable-inline-at-mention-chips` class on synthetic subagent-continuation `<user-query>` shells (which rendered a floating ghost timestamp on the empty subagent wakeup turn while hijacking `lastUserIdx` away from the real Turn-1 user prompt and subagent-dispatch reply); recover orphaned Turn-1 / multi-container subagent timestamps across the full logical turn (`resolveLogicalTurnEvidence` + cross-container `pairedUserQuery`); heal late-stamped user prompts recorded after their paired reply; include legacy `null:u:<hash>` keys in new-chat fallback lookup; and coalesce immediate `relabel()` passes on virtual-scroll mounts.
- **Gemini Adapter**: Refresh `checkRoute()` synchronously inside `gemini.route()` and `checkGenerating()` whenever `location.href` changes so SPA `pushState` navigations never attribute a newly opened or created chat's timestamps to the previous conversation ID.

## 0.2.89 - 2026-12-13

- **MessageTimestamps**: Start synchronously with `sessionStorage` instant write-through (`120ms` IndexedDB persistence + `beforeunload`/`pagehide` flush + cross-tab `data:changed` sync) so rapid reloads never lose timestamps; unify `.conversation-container[id]` bare hex and `message-content[id]` `r_<hex>` keys (`normalizeTurnOrResponseHex`) with intra-turn sub-indexing; persist per-conversation `__inflight_u__` / `__inflight_m__` timestamps across immediate chat switches and reloads; guard `/app` new-chat adoption against leaking `__new__` keys when clicking an existing sidebar chat; scan `#0..#15` fallback occurrences across virtualized scroll windows; add symmetric `user <-> model` turn backfilling without destructive key deletion; and support multi-step Task/tool replies and `@mention`/chip-only prompts.
- **Gemini Adapter**: Fix `textOf()` nullish coalescing (`??` -> `||`) so `content-visibility: auto` off-screen turns fall back to `textContent` instead of returning `""`, fall through empty `.query-text-line` nodes in `messageText(el, "user")`, strip `model-response-message-content` in `responseId()`, and emit `gemini:send` on programmatic `gemini.send()` calls (e.g. `BetterQueue`).

## 0.2.88 - 2026-12-13

- **BetterQueue**: Portal the interactive `.ggpp-q` tray into `#ggpp-layer` (keeping an invisible in-flow `.ggpp-q-slot` spacer inside `input-container` synced to the tray's height and composer pill width) so Gemini's `input-container` stacking contexts, `::before`/`::after` overlays, and `pointer-events` rules can never occlude queue buttons; also disable row `draggable` during button `pointerdown` so slight pointer movement never cancels button clicks.
- **MessageTimestamps**: Remove the 10-minute inter-turn cliff in `isFallbackTimestampConsistent` that dropped valid fallback timestamps whenever turns were >10 minutes apart; store and look up both `turn` and `responseId` stable keys together (cross-promoting when one arrives later); stop `relabel()` from discarding `unstampedReplyByConv` before chat DOM hydrates; retry late-hydrating `user-query` mounts up to 4 times; backfill missing user timestamps from verified paired model replies; and flush pending timestamp saves on `pagehide`/`visibilitychange`.

## 0.2.87 - 2026-12-13

- **UI Tooltip**: Fix invisible light-on-light text and oversized pill geometry on GG++ native tooltips caused by unscoped `mat-tooltip-component` style probing inheriting dark-mode body text color; style `#ggpp-layer .ggpp-mat-tooltip` directly with theme-synced high-contrast Material 3 inverse pill tokens (`#e3e3e3` / `#1f1f1f` in dark mode, `#303030` / `#f2f2f2` in light mode, `9999px` capsule radius).

## 0.2.86 - 2026-12-13

- **CompactRightSidebar**: New plugin that collapses the wide right-sidebar entry pill in the top bar (e.g. "Getting started") into a compact icon button.
- **MessageTimestamps**: Persist fallback keys for streaming replies and new `/app` chats across chat switches, promote them to stable IDs on return, and skip empty subagent wakeup turns.
- **ResponseTimer**: Preserve running and completed reply timers across chat switches, keep active tool-call thinking turns running, and reactivate paused turn badges.
- **RecentTopics & UI**: Switch RecentTopics to the Google four-color tonal palette and align GG++ button tooltips with Gemini native Material pill tooltips.
- **Menus & BetterNavigator**: Add safe-triangle (menu-aim) protection to native flyout menus, `ui.menu` submenus, and root Settings panel hover-off so diagonal pointer movement into a submenu never closes it prematurely, plus a hover bridge on BetterNavigator's outline menu.
- **BetterQueue**: Re-enable `pointer-events: auto` on `.ggpp-q` (overriding Gemini's `pointer-events: none` on `input-container`), stop button click propagation, and prevent `draggable` rows from hijacking button clicks so all queue controls respond reliably.

## 0.2.85 - 2026-12-13

- **MessageTimestamps**: Revert v0.2.84 changes (`9003ca6`) while performing root-cause analysis on missing timestamps and chat-switch timer stalls.

## 0.2.84 - 2026-12-13

- **MessageTimestamps**: Fix missing Turn-1 timestamps in brand-new chats started from `/app` (adopt `null -> conversationId` without resetting the route grace window), skip empty/hidden subagent-wakeup `user-query` nodes so ghost timestamps never float in empty space, and stamp delayed subagent follow-up replies with their actual mount time.

## 0.2.83 - 2026-12-13

- **MessageTimestamps**: Stamp newly mounted `model-response` elements immediately via `pendingStamps` and `shouldAutoStampLiveModelResponse` (covering fast connector/tool replies that finish before `response-end` and steered replies where a follow-up `user-query` arrives before completion), and stop skipping `lastModelIdx` in `gemini:response-end` when a steer prompt mounts after it.

## 0.2.82 - 2026-12-13

- **MessageTimestamps**: Reserve `18px` top padding inside `user-query[data-ggpp-ts]` (`overflow: visible`) and clamp `--ggpp-ts-top` to `>= 0px` via `computeUserTimestampOffsets` (also supporting image-only prompts), preventing steer and attachment-bearing user timestamps from protruding above `user-query` at `-17px` and being clipped by ancestor overflow containers.

## 0.2.81 - 2026-12-13

- **MessageTimestamps**: Stamp steer/follow-up user messages sent mid-generation by broadening send/steer button click detection and auto-stamping newly appended bottom `user-query` nodes while generating (guarded against route-load and scroll-up history).
- **BetterQueue**: Mount the queue tray inside `input-container` directly above `.input-area-container` / `input-area-v2` with `position: relative; z-index: 3` and match its width to the inner composer pill so Task/sticky composers never overlap the queue.

## 0.2.80 - 2026-12-13

- **MessageTimestamps**: Reject positional/framework DOM IDs (`user-query-content-0`, `model-response-0`, `cdk-*`, `mat-*`) via `isStableDomId`, guard `sentAt` against staleness (`> 60s`) and cross-conversation leakage, and validate/self-heal stored user-prompt timestamps against neighbor chronology and their paired `model-response` timestamp (eliminating lingering wrong dates like `12月11日 18:43` on repeated prompts such as `重试`).

## 0.2.79 - 2026-12-12

- **MessageTimestamps**: Revert the over-broad ancestor checks and `[class*="avatar" i]` wildcard introduced in `v0.2.77` (which matched Gemini's `.response-container-with-gpi-avatar` wrapper and `display: contents` Angular hosts whose `getBoundingClientRect()` is `0×0`), returning to the clean `v0.2.76` `TreeWalker` + `Range` baseline with only two surgical fixes: remove `[aria-hidden="true"]` from the ignore list and replace `.ggpp-rt-badge` with exact injected badge selectors (`.ggpp-response-timer`, `#ggpp-response-model`, `.ggpp-star-btn`, `.ggpp-cls`).

## 0.2.78 - 2026-12-12

- **MessageTimestamps**: Replace the broad `[class*="ggpp-"]` ignore filter with exact injected badge selectors (`.ggpp-response-timer`, `#ggpp-response-model`, `.ggpp-star-btn`, `.ggpp-cls`) so `WiderChat`'s `.ggpp-wide` class on response/query wrappers never causes `TreeWalker` to skip every text node inside `model-response`.

## 0.2.77 - 2026-12-12

- **MessageTimestamps**: Remove `[aria-hidden="true"]` from the text-anchor ignore list (Angular Material / GDS thinking header buttons wrap visible titles in `aria-hidden="true"`), replace `.ggpp-rt-badge` with `.ggpp-response-timer` + `[class*="ggpp-"]` / `[id^="ggpp-"]` so timestamps never align to GG++'s own timer badge (`1m 35s`), walk ancestors up to `model-response` to skip clipped/hidden screen-reader containers and icon fonts (`Luminous Symbols` / `gem-icon`), traverse open Shadow DOM and sibling `.conversation-container` thinking headers, and never let a `0px` leading text node short-circuit an indented offset.

## 0.2.76 - 2026-12-12

- **MessageTimestamps**: Measure the exact rendered left edge of the first visible text character inside `model-response` via `TreeWalker` + `Range` (skipping `.cdk-visually-hidden`, icons, and timer badges), so timestamps align cleanly above collapsed thinking headers (`正在调查问题未解决的原因` / `Finished thinking`) even when outer wrappers or buttons span full width.
- **ChatListStatus**: Remove `min-height: 100%` on `remy-goal-status-badge` and enforce horizontal `flex-direction: row; flex-wrap: nowrap; width: auto` on trailing sidebar containers so the fallback spinner sits cleanly side-by-side with the pin icon instead of pushing it below the row.
- **AutoDismissBreak**: Broaden hourglass icon detection (`data-mat-icon-name` / `hourglass*`), add a safe `mat-dialog-container` / `[role="dialog"]` fallback matching break-reminder copy + `Got it` / `知道了` button (while continuing to exclude GG++ UI and message content), observe attribute updates, and re-scan on `visibilitychange`.

## 0.2.75 - 2026-12-12

- **AutoConnectConnector**: Support custom/Shadow DOM risk checkboxes (`gem-checkbox`, `md-checkbox`, `mat-checkbox`, `<label>`) in `Connect this MCP server` dialogs, and block re-clicking the inline `Continue` card behind an already-open MCP dialog (fixing infinite popup loops).
- **ResponseTimer**: Always prefer the newest `.conversation-container` turn, reject stale `model-response` nodes that precede the latest `user-query` or already carry a completed timer badge, and match non-button `Thinking it through...` headers before the chevron mounts so new timers never attach to the previous turn.
- **MessageTimestamps**: Fix model timestamp left-alignment snapping to `0` when a full-width wrapper precedes an indented thinking header, pair `user-query` keys with adjacent `model-response` IDs plus live `WeakMap` pending stamps, and reject stale legacy text-hash fallback timestamps that violate neighbor chronology in virtualized long chats.

## 0.2.74 - 2026-12-12

- **AutoConnectConnector**: New opt-in plugin that automatically reconnects user-specified MCP connectors / custom apps (configured by name or MCP server URL/host) when Gemini disconnects mid-task — clicking `Continue` on the inline prompt card and then checking the risk acknowledgement and clicking `Connect` in the `Connect this MCP server` confirmation dialog.

## 0.2.73 - 2026-12-12

- **ResponseTimer**: Detect Gemini's new Task/Agent thinking header buttons (e.g. `Thinking it through... >`) via broader selectors and visible label matching, search `.conversation-container` when thinking mounts outside `model-response`, and start reliably on `gemini:generating`, `gemini:route`, and response mount.
- **ThinkingPanel**: Broaden thinking/tool-call container CSS scope (including scrim/mask/vignette and pseudo-elements) and add a lightweight runtime gradient-overlay cleaner (`cleanThinkingGradients`) so obfuscated dark top-fade bands over tool-call lists are removed cleanly.
- **MessageTimestamps**: Disambiguate repeated identical user prompts (e.g. multiple `"重试"` messages in one chat) by preferring turn/sibling-response IDs and adding an occurrence index (`#1`, `#2`, ...) to fallback text-hash keys, so newer identical prompts no longer reuse the earliest message's date.

## 0.2.72 - 2026-12-12

- **ChatListStatus**: Fix misaligned status marks (spinner and completed/error dots) in sidebar conversation rows by enforcing full-height flex centering on `remy-goal-status-badge` and `.hovered-trailing-content` hosts, keeping a uniform `16×16` centered `.ggpp-cls` box with `::after` 8px dots for `done`/`error` states so dots align on the exact same axis as the spinner, preserving pinned icons when unhovered, and anchoring the fallback row mount cleanly at the vertically centered trailing edge.

## 0.2.71 - 2026-12-12

- **Network Hook (`netHook`)**: Return the original `window.fetch` Promise synchronously instead of wrapping every `fetch` in an isolated-world `async function` (which bypassed Angular/Zone.js Promise tracking and could leave Gemini's sidebar stuck on the loading spinner), limit `res.clone()` stream tapping to reply/model RPC URLs instead of all Google/signaler/asset fetches, and store XHR metadata in a `WeakMap`.
- **UsageObserver**: Patch `XMLHttpRequest.prototype.open`/`send` via a `WeakMap` instead of replacing the `window.XMLHttpRequest` constructor, skip raw `<script>` injection when Trusted Types is enforced without a default policy (eliminating `TrustedScript`/`TrustedScriptURL` console errors), and fall back cleanly to verified direct `unsafeWindow` hooks on Chromium.
- **SidebarMore & NoStarters**: Defer inserting the promoted `Customize` item into Angular's sidebar container until sidebar hydration completes (`.content-loaded` and not `.is-loading`), strip `ng-star-inserted` with block layout, add a `MutationObserver` self-mutation guard, and avoid redundant attribute writes on unchanged nodes.

## 0.2.70 - 2026-12-12

- **CustomGreeting / Gemini Adapter**: Extend `SEL.greeting` to match Gemini's new home greeting (`modular-zero-state assistant-messages-primary h1` / `modular-zero-state h1:not(.ggpp-greeting)`), which no longer uses `.greeting-headline`.
- **NoStarters**: Harden both CSS sibling selectors and JS `markZeroStateRecommendations` guards to protect `assistant-messages-primary` and `h1` directly as well as wrapper elements.

## 0.2.69 - 2026-12-12

- **NoStarters**: Scope `zero-state-block-picker` hiding strictly to `zero-state-block-picker:has(suggestion-block, suggestion)` so the greeting picker (`assistant-messages-primary` / `h1`) above the composer stays visible.

## 0.2.68 - 2026-12-12

- **NoStarters**: Hide `zero-state-block-picker`, `suggestion-block`, `suggestion`, and its `.bottom-section-container` directly inside `modular-zero-state` (matching the live Gemini home screen DOM where Task/Neon recommendations live inside `<zero-state-block-picker>` rather than as its sibling).

## 0.2.67 - 2026-12-12

- **SidebarMore**: Fix **Hide New chat** to match all sidebar `New chat` entries across `side-nav-action-button`, nested `new-chat-button` triggers, icons (`edit_square` / `gemini_chat`), and localized labels (`New chat` / `新对话` / `发起新对话`).
- **NoStarters**: Extend home-screen declutter to hide the Task/Neon recommendation list below the `Chat | Task` toggle (`chat-spark-toggle`) via both CSS and safe sibling marking while keeping the greeting, composer, and toggle intact.

## 0.2.66 - 2026-12-12

- **ChatListStatus**: Switch from a custom SVG ring to Gemini's native `progress_activity` (`lumi-symbols` `mat-icon`) spinner, exclude `.ggpp-cls-icon` from the `:has(...)` hide rule, and ignore wrapper containers hosting `.ggpp-cls` in `rowHasNativeGeneratingSpinner` so the spinner no longer blinks every 500ms.

## 0.2.65 - 2026-12-12

- **ChatListStatus**: Build the official open-arc SVG progress spinner with `document.createElementNS` instead of `Element.innerHTML`, fixing Trusted Types CSP errors (`Sink type mismatch violation blocked by CSP`) that caused `chatListStatus` to auto-disable on Gemini.

## 0.2.64 - 2026-12-12

- **MessageTimestamps**: Resolve model reply timestamp alignment using strict selector priority (`modelText > *` → `modelText` → thinking header button) instead of a combined `querySelectorAll`, preventing full-width wrappers from snapping all reply timestamps to the left edge.
- **SidebarMore**: Strip `data-ggpp-sidebar-more-hidden` from cloned `More` popup items and prefer a visible native item as the clone template so folded shortcuts (`Daily brief`, `Library`, `Images`, `Scheduled`) no longer disappear when `Customize` is promoted outside `More`.

## 0.2.63 - 2026-12-11

- **Settings**: Move the `New` badge from the plugin card title row to the bottom-right footer corner so long plugin names no longer truncate.
- **SidebarMore**: Promote `Customize` outside into the sidebar right before `More` whenever "Move Customize into More" is off (even when Gemini natively places `Customize` inside `More`), and add a **Hide New chat** option to hide the sidebar's `New chat` entry.
- **ChatListStatus**: Replace the bordered CSS spinner with Gemini's official open-arc rounded-cap SVG spinner (`progress_activity` style, no background track).
- **MessageTimestamps**: Fix horizontal offset when a reply is still in thinking/tool-call state (`model-thoughts` fallback) and fix vertical occlusion when a user prompt includes uploaded images or file previews above the text bubble.

## 0.2.62 - 2026-12-11

- Add **ComposerBottomOffset** plugin to customize the distance between the bottom composer and the bottom of the page (default `50%`, half of Gemini's original spacing, live slider).
- Add **ResponseTimer** plugin showing a subtle live elapsed timer next to `Thinking it through...` while Gemini responds (with optional tenths and post-completion retention).
- Add **ThinkingPanel** plugin to remove dark mismatched fade bands on tool-call previews, enable scrollable tool-call history, and support a customizable max height when manually expanded.
- Fix **SidebarMore**: fold `Daily brief` into `More` by default so `Customize` stays as the second sidebar item, and strip stale active/background styles on injected `More` popup items on the Connector/Discover page.
- Fix false completion notifications when switching away from a still-spinning chat (`evaluateAwayCompletion` checks sidebar spinner state and requires real stream/spinner transitions), and fix **ChatListStatus** to show the spinner on the active chat and while subagents are running (`N subagents running`).
- Remove web **AutoAllow** plugin now that Gemini natively provides "Always allow".

## 0.2.61 - 2026-12-11

- Sync **RecentTopics**, **MessageStars**, and **BetterSidebar** caches with the Gemini sidebar so renamed chat titles update immediately and deleted conversations are pruned without false positives on paginated lists.

## 0.2.60 - 2026-12-11

- Fix update notification toast re-appearing on chat switch or reload via synchronous `ggpp:updateToastShown` guard, timer zero-remaining close fix, SPA pathname matching in `gemini.navigate()`, and hardened `UILanguageLock` cooldown & `unsafeWindow` reading; also deduplicate `CompleteToast` / `ResponseNotification` and reset `reloadPrompted` when pending reloads clear.
- Reduce Gemini page-load, streaming, and scroll overhead: skip redundant `el.matches()` and idle 700ms full-DOM scans in **Gemini Adapter**, debounce per-response `MutationObserver` in **ResponseModel**, raise `AutoAllow` / `AutoDismissBreak` debounce to 250ms, batch DOM reads/writes + rAF-throttle scroll in **MessageStars**, and pause background-tab polling in **BetterNavigator** and **ChatListStatus**.

## 0.2.59 - 2026-12-11

- Polish the update notification toast to a full-width card with header-aligned close button, combined version badge, hover/focus countdown pause with progress bar, adaptive Chinese/English copy, and clean inline code pill wrapping.
- Align **UsageDisplay** hover tooltip with Gemini's native Material Design 3 inverse-surface tooltip style and preferred below placement.

## 0.2.58 - 2026-12-11

- Redesign the update notification toast and changelog entries with structured layout (version badge, bulleted summary, dedicated `View details →` footer) and proper inline Markdown rendering for **bold** and `code` tokens.

## 0.2.57 - 2026-12-11

- Fix **MessageStars** hiding the Star button prematurely when a model reply or user prompt scrolls near the top of the viewport (`actionBarIsDetachedFromMessage` now only hides truly detached sticky bars whose message body has scrolled off the top).

## 0.2.56 - 2026-12-11

- Add **UILanguageLock** plugin to lock Gemini's web UI language (Chinese `zh-CN` / English `en`) via `?hl=` with instant switching and SPA URL preservation.

## 0.2.55 - 2026-12-08

- Sync runtime `VERSION` with `GM_info.script.version` and the build version so Settings footer and update checks always show the current version.
- Update changelog entries and recent plugin update dates.

## 0.2.54 - 2026-12-08

- Preserve plugin `updated` dates in `KernelFacade.ggDef` so the Plugins **Recent** category tab displays properly.

## 0.2.53 - 2026-12-08

- Fix `SidebarMore` `MutationObserver` infinite loop when opening the sidebar **More** popup, and avoid empty collapsed-rail labels overwriting expanded labels.

## 0.2.51 - 2026-12-08

- Fix `SidebarMore` top-layer **More** popover detection, prevent `GG++` from leaking into the **More** menu, fix `"Luminous Symbols"` icon font in native flyouts, and remove duplicate submenu chevrons.

## 0.2.50 - 2026-12-08

- Add **SidebarMore** plugin to fold sidebar shortcuts (`Library`, `Images`, `Scheduled`, optional `Customize`) into the **More** popup menu.

## 0.2.49 - 2026-12-08

- Keep a subtle theme-aware border on the composer when `ComposerOpacity` is below 100% (including 0%) and remove `overflow: clip`.
- Keep the in-composer usage widget visible during Task/Canvas views and only hide `BetterNavigator` when an open canvas actually overlaps the rail.

## 0.2.48 - 2026-12-07

- Add **ResponseModel** plugin to display which Gemini model generated each reply in the reply **More (`…`)** menu, pixel-aligned with the macOS Gemini desktop app.

## 0.2.45 - 2026-12-07

- Make `ComposerOpacity`, `StreamerMode`, sliders, color pickers, and `showIf` settings apply live without reloading, and fix submenu chevron rendering.

## 0.2.44 - 2026-12-03

- Hide Gemini's footer disclaimer ("AI can make mistakes." and the same line in other languages). HideFooterDisclaimer uses visibility:hidden on `hallucination-disclaimer` and `.hallucination-disclaimer`, so the text is gone and the bottom bar keeps that space. Cleaner's disclaimer switch uses the same rule and no longer uses display:none.

## 0.2.43 - 2026-12-03

- Dismiss Gemini's take-a-break reminder automatically. AutoDismissBreak clicks the acknowledgment on `digital-wellbeing-nudge` (hourglass icon, `dismiss-button`). Server-localized title, body, and button text are covered; other dialogs are left alone.

## 0.2.42 - 2026-12-03

- Unify the installed 0.2.x line with official main: AutoAllow, outline filtering, sidebar status, Nightly favicons, usage tooltips, sidenav settings, and native settings flyouts.
- Keep PreferTask and Task canvas behavior. PreferTask also selects a Chat/Task pill when Gemini's spark toggle is absent, and still leaves open threads alone.
- New installs leave aggressive declutter plugins off. An existing GG++ profile keeps the switches it already had.
- Stamp 0.2.42 so userscript managers treat this build as newer than 0.2.41 and 0.2.21. Update checks stay on the main branch userscript.
- Remove BetterQuotes' extra Quote button. Gemini already quotes selected reply text. Clicking a quoted line in a sent message still jumps back to that passage.

## 0.2.5 - 2026-11-30

- Do not treat leftover chat-window `lm-canvas-styling` as an open Task canvas after Close.

## 0.2.4 - 2026-11-30

- Hide remaining overlays on an open Task canvas (GG++ floating host, CTTF toolbar, Voyager usage pill).

## 0.2.3 - 2026-11-30

- Hide GG++ composer chrome on an open Task canvas (chat bar, mode chips, queue, floating).
- Ignore immersive/canvas stop controls in generating detection and BetterQueue.
- Hide user-message stars with the same detached/canvas rules as model stars.
- PreferTask uses Gemini adapter Task selectors and stays on the home screen.

## 0.2.2 - 2026-11-30

- Hide Gemini Voyager's timeline ruler while a Task canvas is open.

## 0.2.1 - 2026-11-30

- Adapt the outline, stars, chat-list status, and PreferTask to Gemini Task threads.
