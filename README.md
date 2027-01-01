<div align="center">
  <img src="static/icons/userscript.svg" width="72" height="72" alt="GG++ icon" />

  <h1>GG++</h1>

  <p>
    <strong>A plugin-first, unofficial browser userscript mod for <a href="https://gemini.google.com/">Google Gemini</a> on the web</strong><br />
    Built on <a href="https://github.com/0-V-linuxdo/UserscriptPP">Userscript++</a> · Modular · Local-first · Reproducible
  </p>

  <p>
    <a href="userscript/GGPP.user.js"><img src="https://img.shields.io/badge/Install-GGPP.user.js-1a73e8?style=flat-square" alt="Install GGPP.user.js" /></a>
    <a href="sites/gemini/CHANGELOG.md"><img src="https://img.shields.io/badge/Version-0.2.329-8ab4f8?style=flat-square" alt="Version 0.2.329" /></a>
    <a href="https://github.com/0-V-linuxdo/UserscriptPP"><img src="https://img.shields.io/badge/Framework-Userscript%2B%2B-6366f1?style=flat-square" alt="Userscript++" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0--or--later-1e8e3e?style=flat-square" alt="GPL-3.0-or-later" /></a>
  </p>

  <p>
    <a href="#quick-install--settings">Quick Install</a> ·
    <a href="#feature-highlights">Highlights</a> ·
    <a href="#keyboard-shortcuts">Shortcuts</a> ·
    <a href="#plugin-catalog">Plugin Catalog</a> ·
    <a href="#rebuild-from-public-sources">Rebuild from Source</a> ·
    <a href="#source-privacy--licenses">Privacy &amp; Licenses</a>
  </p>
</div>

> [!IMPORTANT]
> **Independent, unofficial project:** GG++ is not affiliated with, endorsed by, or sponsored by Google. Feature implementations live in `sites/gemini`. The existing Google-derived vector icon is retained unchanged; Google rights are reserved and no Google permission is claimed. Provenance, modifications, published brand guidance, and limitations are documented in [ICON-RIGHTS.md](ICON-RIGHTS.md).

---

## Quick Install & Settings

1. Install a compatible userscript manager such as **Violentmonkey** or **Tampermonkey**.
2. Open the checked-in production userscript [**`userscript/GGPP.user.js`**](userscript/GGPP.user.js) (or its raw GitHub URL) and confirm installation.
3. Visit `https://gemini.google.com/*` — GG++ runs strictly on Gemini web pages and ships no browser profile, login state, or private acceptance data.
4. Open the **GG++** entry in Gemini's bottom-left **Settings** menu (hover for quick tab shortcuts via **SettingsFlyout**), or press <kbd>Ctrl</kbd> / <kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>,</kbd> anywhere on the page.

---

## Feature Highlights

| Area | What GG++ Adds |
| :--- | :--- |
| **Queueing & Composer** | Queue follow-up prompts & attachments while Gemini is replying (**BetterQueue**), auto-attach per-chat `@connectors` (**AutoConnectors**), prepend per-chat system presets (**CustomInstructions**), and recall prompt history with `↑` / `↓` (**InputHistory**). |
| **Models & Thinking** | Pin favorite models as one-click chips (**BetterModeSelect**), unlock Thinking effort controls in Task mode (**TaskThinking**), display the generating model on every reply (**ResponseModel**), and keep long tool-call traces scrollable (**ThinkingPanel**). |
| **Navigation & Export** | Skim long conversations from a hoverable outline rail (**BetterNavigator**), star important turns (**MessageStars**), flip between recent chats like Alt-Tab (**RecentTopics**), jump from quoted lines back to source passages (**BetterQuotes**), and export chats to Markdown, HTML, JSON, or TXT (**ExportChat**). |
| **Timers & Live Status** | Track live thinking/generation elapsed time (**ResponseTimer**), stamp local send & completion times (**MessageTimestamps**), view sidebar status spinners/badges (**ChatListStatus**), reflect state in tab favicons (**ChatStateFavicons**), and monitor 5-hour/weekly usage rings (**UsageDisplay**). |
| **Appearance & Clean UI** | Expand chat width on wide displays (**WiderChat**), apply live **Themes** & **QuickCSS**, blur sensitive info while screen-sharing (**StreamerMode**), strip `- Google Gemini` tab suffixes (**CleanTabTitle**), and declutter menus, promos, scrollbars, and chrome. |

---

## Keyboard Shortcuts

| Shortcut | Action | Plugin |
| :--- | :--- | :--- |
| <kbd>Ctrl</kbd> / <kbd>Cmd</kbd> + <kbd>Shift</kbd> + <kbd>,</kbd> | Open GG++ Settings (Plugins, Themes, Quick CSS, Updates) | `Settings` |
| <kbd>Enter</kbd> *(while Gemini is replying)* | Enqueue the current composer draft into the ordered send queue | `BetterQueue` |
| <kbd>Ctrl</kbd> / <kbd>Cmd</kbd> + <kbd>Enter</kbd> | Send immediately or Live-Steer (bypasses `BetterQueue` while keeping `@connectors` & presets) | `Gemini Core` / `AutoConnectors` |
| <kbd>Alt</kbd> + <kbd>Enter</kbd> | Enqueue draft with a delayed send countdown | `BetterQueue` |
| <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>Enter</kbd> | Enqueue draft with loop / repeat options | `BetterQueue` |
| <kbd>Ctrl</kbd> + <kbd>`</kbd> | Flip between recently opened conversations (hold `Ctrl`, tap `` ` ``) | `RecentTopics` |
| <kbd>Ctrl</kbd> + <kbd>M</kbd> | Cycle through pinned Gemini models | `BetterModeSelect` |
| <kbd>↑</kbd> / <kbd>↓</kbd> *(in empty/single-line composer)* | Recall earlier sent prompts (`Esc` restores your unsent draft) | `InputHistory` |

---

## Plugin Catalog

GG++ ships **67 modular plugins** (62 user-configurable feature plugins + 5 core runtime adapters). Every feature plugin can be toggled live without reloading the page unless noted.

<details open>
<summary><strong>1. Composer, Queueing &amp; Automation (10 plugins)</strong></summary>

| Plugin | Default | Description |
| :--- | :---: | :--- |
| **AutoConnectors** | On | Automatically include selected `@connectors` when sending messages in the current conversation (right-click toolbar plug to pause/resume). |
| **AutoConnectConnector** | Off | Auto-reconnect selected connectors when Gemini pauses to confirm a connection. |
| **AutoDismissBreak** | On | Dismiss Gemini's take-a-break reminder automatically. |
| **AutoRetry** | On | Automatically retry a reply that failed with an error. |
| **BetterComposer** | On | Customize composer spacing, frosted transparency, and ambient glow/shadow visibility. |
| **BetterQueue** | On | Press `Enter` while Gemini is replying to queue messages, attachments, quotes, and looped prompts in order. |
| **CustomInstructions** | On | Assign reusable instruction presets per conversation, automatically prepended on send. |
| **EditMentions** | On | Enable the `@` mention popup when editing an already-sent message inline. |
| **InputHistory** | On | Recall earlier prompts with `↑` / `↓` in the message box like a terminal (`Esc` restores draft). |
| **PreferTask** | On | Select Task mode automatically whenever you start a new chat. |

</details>

<details>
<summary><strong>2. Models, Connectors &amp; Thinking Controls (9 plugins)</strong></summary>

| Plugin | Default | Description |
| :--- | :---: | :--- |
| **BetterMentions** | On | Pin, reorder, hide, and customize connector icons inside Gemini's `@` mention popup. |
| **BetterModeSelect** | On | Pin models as one-click chips next to the model picker (`Ctrl+M` cycles pinned models). |
| **CollapseConnectors** | On | Auto-collapse the *Installed* and *All* sections on the Connectors page with click-to-toggle headers. |
| **ConnectorIcons** | On | Replace `@connector` text in sent messages and chips with crisp inline vector/brand icons. |
| **DefaultThinkingIndicator** | On | Replace seasonal thinking animations with Gemini's clean three-dot indicator. |
| **ResponseModel** | On | Display which Gemini model generated each reply in the action bar and overflow (`…`) menu. |
| **SkillBlocker** | Off | Hide named skills or Gems from Gemini's lists and menus. |
| **SubagentPill** | On | Show a status pill above the composer for running background subagents; click to jump to them. |
| **TaskThinking** | On | Unlock the Thinking level submenu in Task mode and configure default thinking effort per model. |

</details>

<details>
<summary><strong>3. Navigation, Reading &amp; Chat Management (10 plugins)</strong></summary>

| Plugin | Default | Description |
| :--- | :---: | :--- |
| **AccountSwitcher** | On | Switch between signed-in Google accounts directly from Gemini's Settings menu. |
| **AutoCollapse** | On | Start long code blocks in replies collapsed with a one-click expand button. |
| **BetterLinks** | On | Customize link and visited-link colors across messages. |
| **BetterNavigator** | On | Hoverable outline rail for long chats — preview turns and click or use `↑` / `↓` to jump. |
| **BetterQuotes** | On | Click quoted lines in your sent prompt to jump back to the exact passage they came from. |
| **BetterSidebar** | On | Side panel enhancements: hover header actions, bulk delete, section state persistence, and shortcut folding. |
| **ExportChat** | On | Export the open conversation as Markdown, HTML, JSON, or plain text from the conversation menu. |
| **Incognito** | Off | Turn on Temporary Chat automatically whenever you start a new conversation. |
| **MessageStars** | On | Star any message from its hover toolbar and jump back from the top-bar starred list. |
| **RecentTopics** | On | Hold `Ctrl` and press `` ` `` to flip between recently opened chats, like Alt-Tab. |
| **UserQuotes** | On | Render `"Quote"` reply actions cleanly across user and model passages. |

</details>

<details>
<summary><strong>4. Status, Timers, Usage &amp; Notifications (8 plugins)</strong></summary>

| Plugin | Default | Description |
| :--- | :---: | :--- |
| **ChatListStatus** | On | Mark conversations in the left sidebar as replying, finished, or errored in real time. |
| **ChatStateFavicons** | On | Update the browser tab favicon to reflect chat state: generating, done, draft ready, or error. |
| **CleanTabTitle** | On | Strip trailing `- Google Gemini` branding suffixes from browser tab titles with zero flicker. |
| **CompleteToast** | On | Show an in-page toast when a reply finishes in a background chat or hidden tab; click to open. |
| **Diagnostics** | On | Inspect GG++ selector health and log lifecycle events for troubleshooting. |
| **MessageTimestamps** | On | Record and display local send & reply completion timestamps aligned to each turn. |
| **ResponseNotification** | On | Play a sound and send a system notification when Gemini finishes a reply. |
| **ResponseTimer** | On | Show a live elapsed timer pill next to Gemini's thinking header and preserve completion duration. |
| **UsageDisplay** | On | Show 5-hour and weekly Gemini usage limits as a compact progress ring in the composer toolbar. |

</details>

<details>
<summary><strong>5. Appearance, Themes, Privacy &amp; UI Decluttering (23 plugins + 5 Core Modules)</strong></summary>

| Plugin | Default | Description |
| :--- | :---: | :--- |
| **Cleaner** | Off | Hide upgrade prompts, promotional banners, and locked model upsells. |
| **CompactRightSidebar** | On | Collapse wide right-sidebar top-bar entry pills into compact icons. |
| **CustomGreeting** | On | Replace the home screen greeting with custom phrases (rotating per visit, timer, or click). |
| **CustomSidebarIdentity** | On | Customize the side panel's displayed account name and avatar locally. |
| **HideAgentEntry** | Off | Hide the Agent / Task intro emblem and promotional cards. |
| **HideAnswerNow** | Off | Hide Gemini's floating *"Answer now"* skip button during thinking. |
| **HideFooterDisclaimer** | Off | Hide the bottom footer disclaimer without shifting composer layout. |
| **NoDictation** | Off | Hide the microphone (voice dictation) button in the composer. |
| **NoShareLink** | Off | Hide buttons that create public conversation share links. |
| **NoSidebarIdentity** | Off | Hide your name, email, and plan badge in the side panel while keeping the avatar clickable. |
| **NoStarters** | Off | Hide suggested starter prompts, task cards, and home screen recommendations. |
| **Oneko** | On | A pixel cat follows your mouse cursor and naps when idle. |
| **QuickCSS** | On | Live-edit custom CSS applied to Gemini instantly as you type. |
| **ResponseMenuCleaner** | On | Hide unwanted items in Gemini's reply overflow (`…`) menu and relocate/hide inline Like/Star buttons. |
| **SettingsFlyout** | On | Hover **GG++** in Gemini's Settings menu for instant flyout shortcuts to tabs and favorite plugins. |
| **SettingsMenuCleaner** | On | Hide unwanted entries from Gemini's bottom-left Settings menu with per-item toggles. |
| **SlimScrollbar** | On | Slim down thick sidebar and page scrollbars into a sleek minimal pill. |
| **Starry** | On | Render a subtle twinkling starfield backdrop behind the page. |
| **StreamerMode** | On | Blur personal details while screen-sharing; hover any blurred element to reveal it temporarily. |
| **Themes** | On | Load external CSS themes from URLs or manage local custom themes. |
| **ThinkingPanel** | On | Clean up tool-call fade masks, enable scrollable thinking history, and cap expanded panel height. |
| **UILanguageLock** | Off | Lock Gemini's interface language (Chinese or English) and switch automatically. |
| **WiderChat** | On | Expand the conversation column and composer width to make full use of wide monitors. |
| *Core Runtime* | Required | `Gemini Adapter`, `UI Kit`, `Settings`, `Composer Buttons` (`chatBar`), and `Menu Items` (`menus`). |

</details>

---

## Rebuild from Public Sources

GG++ can be rebuilt deterministically from locked public sources with no personal checkout path or global Node configuration.

### Environment & Pinned Dependencies

| Component | Tested / Required Version | Notes |
| :--- | :--- | :--- |
| **Node.js** | Tested **24.19.0** (`>= 20` required) | Runs framework preparation & esbuild packaging scripts |
| **Bun** | Tested **1.3.14** | Installs locked dev tooling (`bun.lock`) and runs the test suite |
| **Userscript++** | Commit `a2390fa39ea8387227aef920eccdad6e8a935061` | Verified by archive SHA-256 and upstream `package-lock.json` SHA-256 in `build-dependencies.json` |
| **Bundler / UI** | **esbuild 0.25.10** · **Preact 10.29.8** | Installed inside the extracted framework tree via `npm ci` |

### Step-by-Step Build

```bash
# 1. Install locked project devDependencies
bun install --frozen-lockfile

# 2. Download, SHA256-verify, and provision the pinned Userscript++ framework
node scripts/prepare-framework.mjs

# 3. Run all GG++ unit & publication-packaging tests (sites/ and scripts/)
bun run test

# 4. Build the production userscript bundle
bun run build
```

### Build Notes & Reproducibility Guarantees

- **Framework Directory (`USPP_DIR`)**: By default, `scripts/prepare-framework.mjs` provisions Userscript++ into `.build-deps/UserscriptPP` (refusing to overwrite an existing directory, never cloning via Git or touching user auth) and also accepts `--archive <downloaded-file>` with identical SHA-256 + lockfile verification. To keep `.build-deps` outside the checkout, set `USPP_DIR` to a dedicated directory for both preparation and build (`export USPP_DIR=...` on POSIX; `$env:USPP_DIR=...` on PowerShell). Root `bun.lock` alone does not install the framework.
- **Build Outputs**:
  - Checked-in distributables: `userscript/GGPP.user.js` and `userscript/GGPP.meta.js`.
  - Local ignored mirror: `dist/GGPP.user.js` (byte-identical compatibility copy; dev/watch builds and source maps remain local and untracked).
- **Deterministic Packaging**: Production packaging strips only AST-confirmed standalone generated source-origin path comments while preserving all runtime tokens and literal spellings, embeds full legal notices, and prevents temporary build-directory paths from leaking into output. Two builds from identical sources in different temporary directories produce byte-identical bundles (packaging changes naturally produce a new SHA).
- **TypeScript Notes**: Legacy browser-extension entrypoints are intentionally excluded from this userscript-only repository. `tsconfig.json` includes `sites`; runtime undeclared-identifier and TDZ checks are enforced in `bun run test`, though a full repository-wide strict `tsc` pass across all ambient Violentmonkey globals is not claimed separately.

---

## Source, Privacy & Licenses

| Document | Scope |
| :--- | :--- |
| [**LICENSE**](LICENSE) | **GPL-3.0-or-later** applies to GG++ and the embedded Userscript++ framework. Full verbatim GPLv3 text is embedded in `userscript/GGPP.user.js` so standalone downloads retain complete license terms. |
| [**THIRD_PARTY_NOTICES.md**](THIRD_PARTY_NOTICES.md) | Third-party notices and upstream license terms embedded alongside GPLv3 in production builds. |
| [**PRIVACY.md**](PRIVACY.md) | Local storage model, page/network observation scope (including `@connect *` for user-configured theme/sound URLs and Gemini's own endpoints), and zero-analytics policy. |
| [**ICON-RIGHTS.md**](ICON-RIGHTS.md) | Vector icon provenance, compound-path modifications, published Google brand guidance, and third-party trademark/copyright reservation (Google marks are not granted by the GPL). |
