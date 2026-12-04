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
