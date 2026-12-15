# GG++ native host (Gemini.app)

Sunbird-style loader for the **official** Gemini macOS app. This is not a `gemini.google.com` wrapper and not a userscript inject.

- Official `/Applications/Gemini.app` is never written.
- Launcher: `~/Applications/GG++.app` (Finder name **Gemini**, Gemini icon). Click this — Tweaks-for-Dia style. It only opens the copy; it does **not** run `install.sh`.
- Working copy: `~/Library/Application Support/GGPP/Gemini++.app` (APFS clone, ad-hoc signed **without** Hardened Runtime). Do not launch this path yourself.
- `libggpp.dylib` is weak-loaded only into that copy. Official `/Applications/Gemini.app` stays untouched.
- Patches live under menu bar **GG++ → Patches…** (also **Gemini → Patches…** / ⌘⇧,). Like Dia → Settings → Patches, but Gemini rebuilds its app menu so the GG++ menu is the reliable entry. No menu-extra.
- `googlegemini://` stays on the original app (URL types stripped from the copy)
- Copy PlugIns are removed so FinderSync/Widget are not duplicated

## Build / install

```sh
sh native-macos/scripts/install.sh
open -n "$HOME/Applications/GG++.app"   # shows as Gemini; not /Applications/Gemini.app
```

Menu **Gemini → Patches…**. Log: `~/Library/Logs/GGPP/loader.log`.

Accessibility permission is required for NoDictation. If macOS prompts, allow Gemini (copy folder is Gemini++.app; menu bar stays Gemini, Tweaks-for-Dia style).

## Do not

- Patch `/Applications/Gemini.app`
- Turn SIP off
- Frida the Google-signed original
- Treat this as a replacement for the Nightly/Helium userscript

## NoDictation (mic)

The Gemini composer is frosted glass. Do **not** paint a background disk over the mic:
sampled/canvas fills show up as a gray/black patch on the pill (especially in Task,
where there is no mic and the Chat kill-rect sits in empty space next to Hydrogen).

The loader hides the Chat mic glyph with CALayer hide and drops a **clear**
click-eater (`GGPP.NoDictationCover`) on the Chat kill rect. Task mode
(`chat-input-mode-assign` selected) skips AX hide, layer-masks, and covers —
Task home has no microphone. Speak-to-Window overlay frames are ignored unless
they are composer-sized icon buttons.

## NoSidebarIdentity (name)

The sidebar footer is frosted glass. Do **not** even-odd-punch the hosting/glass
layer or paint a sampled bar over the name: that shows up as a black rectangle
beside the avatar, with Pro still visible underneath.

Hide the name/email with CALayer hide (`opacity=0`, `hidden=YES`) and view
`hidden`/`alpha=0`, same as NoDictation. Leave the W avatar clickable. Hide
Pro only when StreamerMode is on or `hidePlan` is on.

Do not `killall Gemini`. Restart only `Gemini++.app`. After replacing `libggpp.dylib`,
copy + ad-hoc `codesign --force --sign -` the dest file, then `open -n` the copy.
Overwriting a mapped dylib in place can SIGKILL with `Code Signature Invalid`.

## Keyboard Shortcuts

- `⌘⇧,` — Open **GG++ Patches…** settings window
- `⌘⇧E` — **Export Chat…** (Markdown / JSON / Plain Text / HTML)
- `⌘⇧S` — **Starred Messages…** window
- `⌘⇧Q` — **Quote Selection** into composer (`>` lines)
- `⌃M` — **BetterModeSelect** (open Gemini's model picker)
- `` ⌃` `` — **RecentTopics** (cycle recently opened sidebar chats)
- `⌃S` — **BetterSidebar** (toggle sidebar, when enabled)
- `↑` / `↓` / `Home` / `End` / `⌘↑` / `⌘↓` — **BetterNavigator** jump between messages (when composer is unfocused)

## Web GG++ ↔ macOS Native Parity

| Web Plugin | macOS Status | Implementation / Notes |
|---|---|---|
| `accountSwitcher` | Native Built-in | Native macOS app account menu in sidebar footer |
| `autoAllow` | Native Patch | `AutoAllow.m` (`autoAllow`) |
| `autoCollapse` | Native Patch | `AutoCollapse.m` (`autoCollapse`) + `phoenix-transcript.js` |
| `autoRetry` | Native Patch | `AutoRetry.m` (`autoRetry`) |
| `betterLinks` | Native Patch | `BetterLinks.m` (`betterLinks`) + `phoenix-transcript.js` |
| `betterModeSelect` | Native Patch | `BetterModeSelect.m` (`betterModeSelect`, `⌃M`) |
| `betterNavigator` | Native Patch | `Phoenix.m` (`betterNavigator`, rail, hover outline, keyboard nav) |
| `betterQueue` | Native Built-in | `BetterQueue.m` (`betterQueue`) detects Gemini's native queue tray |
| `betterQuotes` | Native Patch | `BetterQuotes.m` (`betterQuotes`, floating Quote pill & `⌘⇧Q`) + `phoenix-transcript.js` |
| `betterSidebar` | Native Patch | `BetterSidebar.m` (`betterSidebar`, `⌃S` toggle, start collapsed) |
| `chatBar` | Host Menu / UI | Exposed via `GG++` menu bar & Patches window |
| `chatListStatus` | Native Patch | `ChatListStatus.m` (`chatListStatus`) inspects native status badges |
| `chatStateFavicons` | Desktop Equivalent | `ChatStateDock.m` (`chatStateDock`, Dock icon badge `…` / `✓` / `!`) |
| `cleaner` | Native Patch | `Cleaner.m` (`cleaner`: upgrade, get app, promo, banners, disclaimer) |
| `completeToast` | Native Patch | `CompleteToast.m` (`completeToast`, floating non-activating HUD toast) |
| `composerOpacity` | Native Patch | `ComposerOpacity.m` (`composerOpacity`) |
| `customGreeting` | Native Patch | `CustomGreeting.m` (`customGreeting`) |
| `customInstructions` | Native Patch | `CustomInstructions.m` (`customInstructions`, prepends preset on send) |
| `customSidebarIdentity` | Native Patch | `CustomSidebarIdentity.m` (`customSidebarIdentity`, layer-hide + transparent overlay) |
| `diagnostics` | Host Built-in | `Copy View Tree` & `Open log` (`~/Library/Logs/GGPP/loader.log`) |
| `exportChat` | Native Patch | `ExportChat.m` (`exportChat`, Markdown / JSON / Text / HTML save dialog) |
| `gemini` | Native Core | `StdPatch.m` & `ChromeScan.m` |
| `hideBlueBackground` | Native Patch | `HideBlueBackground.m` (`hideBlueBackground`, hides native CALayer blue glow) |
| `incognito` | Native Patch | `Incognito.m` (`incognito`) |
| `layoutReflow` | Native Patch | `LayoutReflow.m` (`layoutReflow`, reflows transcript layout on stream end / overlap) |
| `inputHistory` | Native Patch | `InputHistory.m` (`inputHistory`, multiline-safe `↑`/`↓` + history window) |
| `menus` | Host Menu | `Host.m` (`GG++` menu bar + `Gemini → Patches…`) |
| `messageStars` | Native Patch | `Phoenix.m` (`messageStars` + **Starred Messages…** window) |
| `messageTimestamps` | Native Patch | `MessageTimestamps.m` (`messageTimestamps`) |
| `modelLock` | Native Patch | `ModelLock.m` (`modelLock`) |
| `noDictation` | Native Patch | `NoDictation.m` (`noDictation`, layer-hide + clear click cover) |
| `noShareLink` | Native Patch | `NoShareLink.m` (`noShareLink`) |
| `noSidebarIdentity` | Native Patch | `NoSidebarIdentity.m` (`noSidebarIdentity`, layer-hide only) |
| `noStarters` | Native Patch | `NoStarters.m` (`noStarters`) |
| `oneko` | Native Patch | `Oneko.m` (`oneko`, floating click-through cursor cat) |
| `preferTask` | Native Patch | `PreferTask.m` (`preferTask`) |
| `quickCss` | Web-Only N/A | Native Gemini.app UI is SwiftUI/AppKit, not DOM/CSS |
| `recentTopics` | Native Patch | `RecentTopics.m` (`recentTopics`, `` ⌃` ``) |
| `responseNotification` | Native Patch | `ResponseNotification.m` (`responseNotification`, sound + macOS notification) |
| `settings` | Host Window | `Host.m` (`Patches…` with search filter & inline per-patch settings) |
| `settingsFlyout` | Native Patch | `SettingsFlyout.m` (`settingsFlyout`, native settings flyout integration) |
| `skillBlocker` | Native Patch | `SkillBlocker.m` (`skillBlocker`) |
| `starry` | Native Patch | `Starry.m` (`starry`, transparent click-through star field) |
| `streamerMode` | Native Patch | `StreamerMode.m` (`streamerMode`, layer-hide only) |
| `themes` | Web-Only N/A | Native Gemini.app uses macOS system Light/Dark appearance |
| `ui` | Host Core | `StdPatch.m` floating toast & `Host.m` WKWebView panel (`js/settings-host.html`) |
| `usageDisplay` | Native Patch | `UsageDisplay.m` (`usageDisplay`, `GetUsageInfo` RPC + on-screen fallback) |
| `userQuotes` | Native Patch | `UserQuotes.m` (`userQuotes`) + `phoenix-transcript.js` |
| `widerChat` | Web-Only N/A | Native macOS window/column sizing is controlled natively by resizing the window |
