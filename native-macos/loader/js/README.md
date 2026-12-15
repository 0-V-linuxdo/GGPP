# Embedded WebView Assets

- `phoenix-transcript.js` — injected into Gemini's `ReactTranscriptWKWebView` by `Patches/Phoenix.m` to provide Navigator, MessageStars, AutoCollapse, BetterLinks, BetterQuotes, and UserQuotes.
- `settings-host.html` — rendered inside the GG++ settings `WKWebView` by `Host.m`.

Both files are compiled automatically into `include/phoenix_transcript_js.h` and `include/settings_host_html.h` by `native-macos/loader/Makefile` during `make`.
