# Phoenix transcript JS

Injected into Gemini.app's in-process `ReactTranscriptWKWebView` via `WKUserScript` (document-start, main frame). This is not a `gemini.google.com` wrapper.

Native: `Patches/Phoenix.m` adds the script and `webkit.messageHandlers.ggpp`.

Bridge:
- wrap `window.__janusReceiveState`
- scroller `[data-testid="chat-transcript-scroller"]`
- `next.chat.messages` / `next.chat.chatId`
