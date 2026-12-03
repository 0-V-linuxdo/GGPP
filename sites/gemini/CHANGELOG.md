# Changelog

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
