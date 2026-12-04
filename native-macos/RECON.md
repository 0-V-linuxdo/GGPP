# Gemini.app native recon

Read-only inspection of `/Applications/Gemini.app` on this Mac (2026-11-30). App not copied, injected, or resigned.

App version `1.150.3.1601`. Bundle ID `com.google.GeminiMacOS`. Team `EQHXZ8M8AV`. Min OS 15.0. Hardened runtime (`CodeDirectory flags=0x10000`). `codesign` reports `Authority=(unavailable)`; `spctl -a -vv` returns `internal error in Code Signing subsystem`. `codesign -d --entitlements :-` warns of an invalid entitlements blob; `codesign -d --entitlements -` still dumps the dict below.

## 1. Main binary

| | |
|---|---|
| Path | `/Applications/Gemini.app/Contents/MacOS/Gemini` |
| Arch | Mach-O 64-bit executable **arm64** (thin, not fat) |
| Size | **302509184** bytes (288M) |
| Header | `MH_MAGIC_64`, PIE, TWOLEVEL, BINDS_TO_WEAK, TLV |

`nm -gU` is empty. `nm -a` has ~9812 rows, almost all undefined imports. Useful Swift/ObjC names are in `strings`, including `_TtC…` class names. Binary is stripped of exported defined symbols.

Linked system WebKit (`WebKit.framework` + `libswiftWebKit.dylib`). Only bundled dylib: `Contents/Frameworks/libswiftCompatibilitySpan.dylib`.

## 2. `nm` / `strings` hits (unique, useful)

### ConversationInputDictationViewModel
- `ConversationInputDictationViewModel`
- `_TtC77googlemac_Shared_Gemini_Core_Conversation_ConversationInputDictationViewModel35ConversationInputDictationViewModel`
- `_isDictationActive`
- `startDictationInModularInput:`
- Nearby: `YourGeminiVegaVoiceDictationController`, `VoiceInputManager`, `VoiceTranscriptionDraftApplier`

### Dictation / microphone / mic button
Composer / chat:
- `SPEAK_PROMPT` → user-facing **Use microphone**
- `LISTENING`
- `ChatInputViewModel: Microphone denied; presenting permission upsell modal.`
- `Tooltip for the microphone button in the chat input.`
- `Tooltip for the microphone button in the chat input for stopping mic input.`
- `CHAT_INPUT_VOICE_*` toasts (no active mic / audio error)

Your Gemini / Schedules:
- `YOUR_GEMINI_VEGA_VOICE_INPUT` → **Voice input**
- `YOUR_GEMINI_VEGA_VOICE_INPUT_HELP` → **Dictates your message with your microphone**
- `YOUR_GEMINI_VEGA_STOP_VOICE_INPUT` → **Stop voice input**
- `YOUR_GEMINI_VEGA_STOP_VOICE_INPUT_HELP` → **Stops voice dictation**
- `SCHEDULES_MICROPHONE_BUTTON_LABEL` → **Voice input**

Live:
- `LIVE_IN_WINDOW_MUTE_MICROPHONE_ACCESSIBILITY_LABEL` → **Mute microphone**
- `LIVE_IN_WINDOW_UNMUTE_MICROPHONE_ACCESSIBILITY_LABEL` → **Unmute microphone**

Ignore Maps/Wear leftovers in the binary (`GmmMicButton`, `wearMicButton`, `pulsating_mic_button`).

### SidebarRowStatusProvider
- `SidebarRowStatusProvider` (protocol)
- `SidebarRowStatusProviderImpl`
- `_TtC100googlemac_Janus_MacApplication_Services_Sidenav_StatusProvider_Implementation_Implementation_ImplLib28SidebarRowStatusProviderImpl`
- Log: `gaiaAccountID is required to construct SidebarRowStatusProviderImpl`

### UsageLimitsService / GetUsageInfo / CheckGeminiQuota
- `UsageLimitsService` / `UsageLimitsServiceImpl`
- `_TtC96googlemac_Janus_MacApplication_Services_UsageLimitsService_Implementation_Implementation_ImplLib22UsageLimitsServiceImpl`
- Source path: `…/UsageLimitsServiceImpl.swift`
- Logs: `UsageLimitsService: GetUsageInfo RPC failed:`
- RPCs:
  - `assistant.mobile.robin.RobinService.GetUsageInfo`
  - `assistant.mobile.robin.RobinService.CheckGeminiQuota`
  - `/$rpc/assistant.mobile.robin.RobinService/GetUsageInfo`
  - `/$rpc/assistant.mobile.robin.RobinService/CheckGeminiQuota`
- Protos: `GetUsageInfoRequest/Response`, `CheckGeminiQuotaRequest/Response`

### ChatInputViewModel / sendChatMessage
- `ChatInputViewModel`
- `_TtC60googlemac_Janus_MacApplication_ViewModels_ChatInputViewModel18ChatInputViewModel`
- Also: `ChatInputModularController`, `mainChatInputViewModel`, `detachedChatInputViewModel`
- `sendChatMessage(chatMessage:notebookID:…)` (several overloads)
- `sendChatMessageCore(chatMessage:notebookID:…)`
- `CapabilityMutatingOpSendChatMessage`

### RobinService
gRPC service `assistant.mobile.robin.RobinService`. High-value methods:

- `ProcessQuery`, `ProcessSession`, `WriteSession`
- `GetUsageInfo`, `CheckGeminiQuota`, `CheckModeFeatureQuota`
- `ListConversations`, `GetConversationTurn`, `ListConversationTurns`
- `AbortGeneration`, `StopInProgressWork`
- `UpdatePluginInstallState`

Lazy ivar: `$__lazy_storage_$_robinService`

### ReactMessageTranscriptToggle / ReactTranscriptWKWebView
- `ReactMessageTranscriptToggle`
- `ReactTranscriptWKWebView`
- `_TtC102…MessageTranscriptUI24ReactTranscriptWKWebView`
- Related: `ReactMessageTranscriptCoordinator`, `ReactMessageTranscriptView`, `ReactTranscriptContainerView`, `ReactTranscriptBridgeProxy`, `ReactMessageTranscriptWebViewPool`, `ReactMessageTranscriptSchemeHandler`

Uses in-process `WKWebView` (`@"WKWebView"`). No nested WebKit helper in the bundle.

### PluginService
- `PluginService` / `PluginServiceImpl`
- `_TtC91googlemac_Janus_MacApplication_Services_PluginService_Implementation_Implementation_ImplLib17PluginServiceImpl`
- Log: `gaiaAccountID is required to construct PluginServiceImpl`
- `remotePluginServiceNotInitialized`
- Robin RPC: `UpdatePluginInstallState`

### group.com.google.gemini
Present as literal. Also `group.com.google.common`, plus unused-looking `group.com.google.gemini.enterprise` / `group.com.google.chrome` strings.

## 3. Info.plist / entitlements / app groups

**URL schemes:** `googlegemini`, `comgooglegemini`  
**LSEnvironment:** absent  
**LSUIElement:** false  
**Handoff:** `com.google.gemini.handoff`  
**Mic usage string:** `Gemini needs access to your microphone for voice input.`

**Embedded entitlements** (`codesign -d --entitlements -`):

```
com.apple.application-identifier = EQHXZ8M8AV.com.google.GeminiMacOS
com.apple.developer.aps-environment = production
com.apple.security.app-sandbox = false
com.apple.security.application-groups = [
  group.com.google.common,
  group.com.google.gemini
]
com.apple.security.automation.apple-events = true
com.apple.security.device.audio-input = true
com.apple.security.device.camera = true
com.apple.security.files.user-selected.read-only = true
com.apple.security.network.client = true
com.apple.security.network.server = true
com.apple.security.personal-information.calendars = true
com.apple.security.personal-information.location = true
keychain-access-groups = [EQHXZ8M8AV.com.google.GeminiMacOS]
```

No `com.apple.security.cs.allow-dyld-environment-variables`.  
No `com.apple.security.cs.disable-library-validation`.  
No `get-task-allow`.

**Provision profile** (`embedded.provisionprofile`, name `Gemini MacOS DeveloperID`, UUID `b504f9a6-4312-4c39-b4b1-c9a34592b419`) is broader than the codesign blob:

- `com.apple.developer.associated-domains = *`
- `com.apple.developer.endpoint-security.client = true`
- extra app group `EQHXZ8M8AV.*`
- keychain `EQHXZ8M8AV.*`

Widget extension also uses `group.com.google.gemini`.

## 4. Nested helpers vs `DYLD_INSERT_LIBRARIES`

Hardened runtime is on **every** nested binary. None allow DYLD env vars. Child spawn can inherit the env var; the kernel still ignores `DYLD_INSERT_LIBRARIES` without that entitlement.

| Binary | Size | Runtime | Entitlements | Inherit DYLD? |
|---|---|---|---|---|
| `Helpers/GeminiAppLauncher.app` (`com.google.GeminiMacOS.launcher`, LSUIElement) | 7.1M | hardened | empty | Env inherit possible if launched as child; **insert ignored** |
| `Helpers/crashpad_handler` | 711K | hardened | empty | same |
| `Helpers/agy` (Go-like agent/CLI helper; MCP / `GEMINI.md` strings) | 201M | hardened | empty | same |
| `Helpers/*_mcp_server` (apple_apps, autodesk, blender, git, obsidian) | 7.3–8.0M each | hardened | empty | same |
| `XPCServices/backup_manager.xpc` (`com.google.GeminiMacOS.backupmanager`) | 528K | hardened | `endpoint-security.client` | **No.** LaunchDaemon `com.google.gemini.backupmanager`, Mach service of same name; launchd, not a Gemini child |
| `PlugIns/FinderSyncExtension.appex` | 196K | hardened | sandbox | system-hosted |
| `PlugIns/GeminiWidgetExtension.appex` | 2.7M | hardened | sandbox + `group.com.google.gemini` | system-hosted |

**No nested WebKit XPC.** `ReactTranscriptWKWebView` / Canvas / AgentBrowser use system `WKWebView`. WebContent/GPU/Networking processes are Apple XPCs and do not take the host app’s `DYLD_INSERT_LIBRARIES`.

Loader implication: injecting the **stock** app via `DYLD_INSERT_LIBRARIES` is blocked. Nested helpers are not an exception.

## 5. AX / labels for hiding dictation

No dedicated `accessibilityIdentifier` for the composer mic. Dotted IDs nearby are queue chrome (`chatInput.queuedPrompt.*`, `chatInput.queuedPromptsTray`), not the mic.

Hide by **AX title / description** (English + zh_CN from `App.strings`):

| Role | EN | zh_CN |
|---|---|---|
| Chat mic button | `Use microphone` (`SPEAK_PROMPT`) | `使用麦克风` |
| Chat mic help | `Dictates your message with your microphone` | (untranslated in zh_CN; EN string still present) |
| Your Gemini / Schedules mic | `Voice input` | `语音输入` (Schedules); Your Gemini key still EN |
| Stop dictation | `Stop voice input` / `Stops voice dictation` | still EN in zh_CN |
| Live mute/unmute | `Mute microphone` / `Unmute microphone` | still EN |
| Settings permission row | `Microphone` | `麦克风` |
| Speak to Window (separate feature) | `Speak to Window` | `全局语音输入` |

Do **not** match generic `Voice` / `Dictate` / VoiceOver chrome. Composer target is `SPEAK_PROMPT` / `使用麦克风`.
