# Changelog

## 0.2.42 - 2026-12-03

- Restore userscript auto-update. Earlier 0.2.x builds were stamped as high as 0.2.41, which userscript managers compare as newer than main's 0.2.5, so those installs never updated. 0.2.42 keeps the current main build and is greater than every previously stamped version.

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
