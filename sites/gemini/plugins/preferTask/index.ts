import { isVisible } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { definePlugin } from "../../shims/types";
import { composerHasQuoteBanner, composerHasStagedAttachments, type GeminiApi } from "../gemini";
import { preferTaskShouldClick } from "../gemini/taskLayout";
import {
  CHAT_VE_JSLOG_PREFIX,
  findTaskTogglePair,
  isTaskToggleSelected,
  TASK_TOGGLE_CHAT,
  TASK_TOGGLE_TASK,
  TASK_VE_JSLOG_PREFIX,
  taskToggleName,
} from "./findTaskToggle";

/** Select Task mode on the new-chat/home screen. */

const TASK_LABEL = /(?:^|\b)(?:task|tasks|assign a task|assign)(?:\b|$)|任务|任務/i;

export const TEMP_ON_SELECTOR = [
  "temp-chat-button button[aria-pressed='true']",
  "gem-icon-button.temp-chat-button[aria-pressed='true'] button",
  "gem-icon-button.temp-chat-button button[aria-pressed='true']",
  "[data-test-id='temp-chat-button'][aria-pressed='true']",
  "[data-testid='temp-chat-button'][aria-pressed='true']",
  "[data-test-id='temporary-chat-button'][aria-pressed='true']",
  "[data-testid='temporary-chat-button'][aria-pressed='true']",
  "[data-test-id*='temp-chat' i][aria-pressed='true']",
  "[data-testid*='temp-chat' i][aria-pressed='true']",
  "[data-test-id*='temporary-chat' i][aria-pressed='true']",
  "[data-testid*='temporary-chat' i][aria-pressed='true']",
  "[data-test-id='temporary-chat-zero-state']",
  "[data-testid='temporary-chat-zero-state']",
  "[data-test-id='temp-chat-button-container'] mat-icon[fonticon='close']",
  "[data-test-id='temp-chat-button-container'] mat-icon[data-mat-icon-name='close']",
  "temp-chat-button mat-icon[fonticon='close']",
  "temp-chat-button mat-icon[data-mat-icon-name='close']",
].join(", ");

const NEW_CHAT_TRIGGER_SEL = [
  "[data-test-id='new-chat-button']",
  "[data-testid='new-chat-button']",
  ".ggpp-sb-plus",
  ".ggpp-bs-plus",
  "a[href='/app']",
  "a[href^='/app?']",
  "a[href*='/u/'][href$='/app']",
  "a[href*='/u/'][href*='/app?']",
].join(", ");

const TEMP_CHAT_TRIGGER_SEL = [
  "temp-chat-button",
  "gem-icon-button.temp-chat-button",
  "[data-test-id='temp-chat-button-container']",
  "[data-test-id*='temp-chat' i]",
  "[data-testid*='temp-chat' i]",
  "[data-test-id*='temporary-chat' i]",
  "[data-testid*='temporary-chat' i]",
].join(", ");

const SESSION_MAX_WATCH_MS = 8000;
const POST_MOUNT_SETTLE_MS = 1000;
const POST_CLICK_SETTLE_MS = 650;
const MIN_CLICK_INTERVAL_MS = 90;
const MAX_AUTO_CLICKS_PER_SESSION = 5;
const NEW_CHAT_RESET_DEDUPE_MS = 30;
const SESSION_BOOT_TICKS_MS = [120, 320, 700, 1400] as const;

/** True when Temporary Chat is currently active on either Island UI or Legacy Angular UI. */
export function isTempChatActive(root: ParentNode = document): boolean {
  try {
    return !!root.querySelector(TEMP_ON_SELECTOR);
  } catch {
    return false;
  }
}

/** Normalize a route URL into a query/hash-independent home session key (e.g. `/app` vs `/gem/foo`), so `?hl=` rewrites do not reset user overrides. */
export function normalizeHomeSessionKey(href: string): string {
  try {
    const u = new URL(href, "https://gemini.google.com");
    const cleanPath = u.pathname.replace(/^\/u\/\d+/, "").replace(/\/+$/, "") || "/";
    return `${u.origin}${cleanPath}`;
  } catch {
    return href.split(/[?#]/)[0] ?? href;
  }
}

/** True if `target` is inside a New Chat button/link (native sidebar, mobile header, or BetterSidebar `+`). */
export function isNewChatTriggerElement(target: Element | null | undefined): boolean {
  if (!target || typeof target.closest !== "function") return false;
  if (target.closest(NEW_CHAT_TRIGGER_SEL)) return true;
  const link = target.closest("a[href]");
  if (!link) return false;
  try {
    const u = new URL(link.getAttribute("href") ?? "", "https://gemini.google.com");
    const p = u.pathname.replace(/^\/u\/\d+/, "").replace(/\/+$/, "");
    return p === "/app";
  } catch {
    return false;
  }
}

export function startPreferTask(ctx: Parameters<NonNullable<Parameters<typeof definePlugin>[0]["start"]>>[0]) {
    const gemini = ctx.use<GeminiApi>("gemini");

    let sessionEpoch = 0;
    let sessionKey = "";
    let sessionStartedAt = 0;
    let firstToggleSeenAt = 0;
    let lastAutoClickAt = 0;
    let autoClicksInSession = 0;
    let sessionSettled = false;
    let settledToggleEl: HTMLElement | null = null;
    let userOverrode = false;
    let userTypedInSession = false;
    let clickingProgrammatically = false;
    let hadTurnsOnHome = false;
    let wasTempChatOn = isTempChatActive(document);
    let lastNewChatResetAt = 0;

    let scopedMo: MutationObserver | null = null;
    let scopedMoRoot: Node | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let expireTimer: ReturnType<typeof setTimeout> | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const isSilentComposerActive = (): boolean => {
      const html = typeof document !== "undefined" ? document.documentElement : null;
      if (!html) return false;
      return (
        html.hasAttribute("data-ggpp-silent-composer") ||
        html.getAttribute("data-ggpp-rewriting") === "1"
      );
    };

    const clearSessionTimers = () => {
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (expireTimer !== null) {
        clearTimeout(expireTimer);
        expireTimer = null;
      }
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
    };

    const stopWatching = () => {
      clearSessionTimers();
      if (scopedMo) {
        scopedMo.disconnect();
        scopedMo = null;
        scopedMoRoot = null;
      }
    };

    const searchRoot = (): ParentNode =>
      gemini.q("[data-chat-island-root], modular-zero-state, chat-window, [data-test-id='chat-container'], main, [role='main']") ??
      document;

    const hasConversationTurns = (): boolean =>
      !!gemini.q("user-query, [data-test-id='user-query'], [data-testid='user-query'], [data-testid='user-prompt-content'], [data-test-id='user-prompt-content'], model-response, [data-test-id='model-response'], [data-testid='model-response'], [data-model-response-turn-id]") || gemini.isGenerating();

    const findControls = (): { chat: HTMLElement | null; task: HTMLElement | null; isSpark: boolean } => {
      const sparkTaskBtn =
        gemini.q(gemini.SEL.sparkTaskButton) ??
        gemini
          .qa(`${gemini.SEL.sparkToggle} button`)
          .find((el) => (el.getAttribute("jslog") ?? "").trim().startsWith(TASK_VE_JSLOG_PREFIX) || TASK_LABEL.test(`${taskToggleName(el)} ${el.getAttribute("aria-label") ?? ""}`)) ??
        null;
      if (sparkTaskBtn && isVisible(sparkTaskBtn)) {
        const sparkChatBtn =
          gemini.q(`${gemini.SEL.sparkChat} button`) ??
          gemini
            .qa(`${gemini.SEL.sparkToggle} button`)
            .find((el) => el !== sparkTaskBtn && ((el.getAttribute("jslog") ?? "").trim().startsWith(CHAT_VE_JSLOG_PREFIX) || TASK_TOGGLE_CHAT.test(taskToggleName(el)))) ??
          null;
        return { chat: sparkChatBtn, task: sparkTaskBtn, isSpark: true };
      }
      const pair = findTaskTogglePair(searchRoot());
      if (pair && isVisible(pair.task)) {
        return { chat: pair.chat, task: pair.task, isSpark: false };
      }
      return { chat: null, task: null, isSpark: false };
    };

    const isButtonDisabled = (btn: HTMLElement): boolean =>
      (btn as HTMLButtonElement).disabled === true ||
      btn.getAttribute("disabled") !== null ||
      btn.getAttribute("aria-disabled") === "true";

    const scheduleTryEnable = (delayMs = 32) => {
      if (ctx.signal.aborted || sessionSettled || userOverrode) return;
      if (debounceTimer !== null) return;
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        tryEnable();
      }, delayMs);
    };

    const ensureScopedObserver = () => {
      if (ctx.signal.aborted || sessionSettled || userOverrode) return;
      const rootNode = searchRoot() as Node;
      const rootConnected =
        rootNode === (typeof document !== "undefined" ? document : null) ||
        (rootNode as { isConnected?: boolean } | null)?.isConnected !== false;
      if (scopedMo && scopedMoRoot === rootNode && rootConnected) return;
      if (scopedMo) {
        scopedMo.disconnect();
        scopedMo = null;
      }
      if (typeof MutationObserver === "undefined" || !rootNode) return;
      scopedMoRoot = rootNode;
      scopedMo = new MutationObserver((records) => {
        if (sessionSettled || userOverrode) {
          stopWatching();
          return;
        }
        for (const rec of records) {
          const t = rec.target instanceof Element ? rec.target : rec.target.parentElement;
          if (t?.closest?.("#ggpp-layer, [data-sidenav-island-root], side-navigation-content")) {
            continue;
          }
          if (t?.closest?.("[data-lexical-editor='true'], .ql-editor")) {
            // Re-evaluate if an outgoing route draft or silent probe just cleared from the persistent editor.
            if (!userTypedInSession && !isSilentComposerActive()) {
              scheduleTryEnable(40);
              return;
            }
            continue;
          }
          scheduleTryEnable(32);
          return;
        }
      });
      scopedMo.observe(rootNode, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          "aria-selected",
          "aria-pressed",
          "aria-checked",
          "data-active",
          "data-composite-item-active",
          "data-state",
          "data-selected",
          "data-zero-state",
          "class",
          "disabled",
          "aria-disabled",
        ],
      });
    };

    const beginSession = () => {
      const r = gemini.route();
      sessionEpoch += 1;
      sessionKey = r.isHome && !r.conversationId ? normalizeHomeSessionKey(r.href) : "";
      sessionStartedAt = Date.now();
      firstToggleSeenAt = 0;
      lastAutoClickAt = 0;
      autoClicksInSession = 0;
      sessionSettled = false;
      settledToggleEl = null;
      userOverrode = false;
      userTypedInSession = false;
      hadTurnsOnHome = false;
      wasTempChatOn = isTempChatActive(document);
      stopWatching();
      if (!r.isHome || r.conversationId) return;

      const epochAtStart = sessionEpoch;
      ensureScopedObserver();
      expireTimer = setTimeout(() => {
        expireTimer = null;
        if (sessionEpoch !== epochAtStart) return;
        stopWatching();
      }, SESSION_MAX_WATCH_MS);

      tryEnable();
      for (const delayMs of SESSION_BOOT_TICKS_MS) {
        ctx.setTimeout(() => {
          if (sessionEpoch === epochAtStart && !sessionSettled && !userOverrode) tryEnable();
        }, delayMs);
      }
    };

    const triggerNewChatSession = () => {
      const now = Date.now();
      if (lastNewChatResetAt > 0 && now - lastNewChatResetAt < NEW_CHAT_RESET_DEDUPE_MS) return;
      lastNewChatResetAt = now;
      ctx.setTimeout(() => beginSession(), 0);
      ctx.setTimeout(() => {
        if (!sessionSettled && !userOverrode) tryEnable();
      }, 80);
    };

    const tryEnable = () => {
      if (ctx.signal.aborted) return;
      const r = gemini.route();
      const onHome = r.isHome && !r.conversationId;
      if (!onHome) {
        sessionKey = "";
        stopWatching();
        return;
      }

      const now = Date.now();
      const nextKey = normalizeHomeSessionKey(r.href);
      if (sessionKey && sessionKey !== nextKey) {
        beginSession();
        return;
      }
      if (!sessionKey) {
        sessionKey = nextKey;
        sessionStartedAt = now;
      }

      const tempOn = isTempChatActive(document);
      if (wasTempChatOn && !tempOn) {
        wasTempChatOn = false;
        beginSession();
        return;
      }
      wasTempChatOn = tempOn;
      if (tempOn) return;

      const hasTurns = hasConversationTurns();
      if (hadTurnsOnHome && !hasTurns) {
        hadTurnsOnHome = false;
        // If we had already settled on an earlier unrouted conversation and turns just cleared into zero-state, start fresh.
        if (sessionSettled || firstToggleSeenAt > 0 || autoClicksInSession > 0) {
          beginSession();
          return;
        }
      }
      hadTurnsOnHome = hasTurns;
      if (hasTurns) {
        // Only settle if turns appeared AFTER we already interacted with or saw the zero-state toggle (e.g. user sent a message on /app).
        // When entering /app from /app/<id>, history.pushState fires before React 19 startTransition unmounts outgoing turns (>320ms on heavy chats);
        // keep watching until outgoing turns unmount instead of prematurely locking sessionSettled = true!
        if (firstToggleSeenAt > 0 || autoClicksInSession > 0) {
          sessionSettled = true;
          stopWatching();
          return;
        }
        ensureScopedObserver();
        return;
      }

      if (sessionSettled && settledToggleEl && !settledToggleEl.isConnected && !userOverrode) {
        // Previous zero-state toggle unmounted while staying on /app (e.g. internal New Chat reset); reopen session for the newly mounted toggle.
        sessionSettled = false;
        settledToggleEl = null;
        firstToggleSeenAt = 0;
        lastAutoClickAt = 0;
        autoClicksInSession = 0;
      }

      if (sessionSettled || userOverrode) {
        stopWatching();
        return;
      }

      // Defer while GG++ is running a silent "@" mention discovery probe so the transient "@" never locks userOverrode.
      if (isSilentComposerActive()) {
        ensureScopedObserver();
        scheduleTryEnable(80);
        return;
      }

      // Never click while text, attachments, or native quotes are staged in the composer. Only lock userOverrode
      // permanently if the user actively typed/pasted/attached during this home session; outgoing route drafts in the
      // persistent Lexical dock may clear 30-150ms after pushState.
      const comp = gemini.composer?.() ?? null;
      const editorHasText =
        gemini.editorText().replace(/\u200b/g, "").trim().length > 0 ||
        composerHasStagedAttachments(comp) ||
        composerHasQuoteBanner(comp);
      if (editorHasText) {
        if (userTypedInSession) {
          userOverrode = true;
          stopWatching();
          return;
        }
        ensureScopedObserver();
        if (now - sessionStartedAt < 1800) {
          scheduleTryEnable(120);
        }
        return;
      }

      ensureScopedObserver();

      const { task: btn, isSpark } = findControls();
      if (btn && firstToggleSeenAt === 0) {
        firstToggleSeenAt = now;
      }

      const taskAlreadySelected =
        !!btn &&
        (isSpark
          ? !!gemini.q(`${gemini.SEL.sparkTask}.gem-segmented-button-selected`) || isTaskToggleSelected(btn)
          : isTaskToggleSelected(btn));

      const settleDeadline = Math.max(
        firstToggleSeenAt > 0 ? firstToggleSeenAt + POST_MOUNT_SETTLE_MS : 0,
        lastAutoClickAt > 0 ? lastAutoClickAt + POST_CLICK_SETTLE_MS : 0,
      );

      if (taskAlreadySelected) {
        if (settleDeadline === 0 || now >= settleDeadline) {
          sessionSettled = true;
          settledToggleEl = btn;
          stopWatching();
          return;
        }
        if (settleTimer === null) {
          const epoch = sessionEpoch;
          settleTimer = setTimeout(() => {
            settleTimer = null;
            if (sessionEpoch === epoch) tryEnable();
          }, Math.max(40, settleDeadline - now + 15));
        }
        return;
      }

      if (
        !preferTaskShouldClick({
          isHome: onHome,
          href: r.href,
          settled: sessionSettled,
          userOverrode,
          hasMessages: hasTurns,
          editorHasText,
          tempChatOn: tempOn,
          taskAlreadySelected,
          hasTaskButton: !!btn,
        })
      ) {
        return;
      }

      if (!btn || isButtonDisabled(btn)) return;
      if (autoClicksInSession >= MAX_AUTO_CLICKS_PER_SESSION) {
        sessionSettled = true;
        stopWatching();
        return;
      }
      if (lastAutoClickAt > 0 && now - lastAutoClickAt < MIN_CLICK_INTERVAL_MS) {
        scheduleTryEnable(MIN_CLICK_INTERVAL_MS - (now - lastAutoClickAt) + 10);
        return;
      }

      autoClicksInSession += 1;
      lastAutoClickAt = now;
      clickingProgrammatically = true;
      try {
        btn.click();
      } finally {
        clickingProgrammatically = false;
      }

      // Re-verify after React/Angular microtask + post-mount hydration window (survives Gemini's +50–120ms reset to Chat).
      const epochAfterClick = sessionEpoch;
      if (settleTimer !== null) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        settleTimer = null;
        if (sessionEpoch === epochAfterClick) tryEnable();
      }, 140);
      ctx.setTimeout(() => {
        if (sessionEpoch === epochAfterClick && !sessionSettled && !userOverrode) tryEnable();
      }, POST_CLICK_SETTLE_MS + 20);
    };

    const handleModeToggleOverride = (target: Element) => {
      const r = gemini.route();
      if (!r.isHome || r.conversationId) return;

      const btn = target.closest?.("button, [role='tab'], [role='button'], [role='radio']") as HTMLElement | null;
      if (!btn) return;
      const jslog = (btn.getAttribute("jslog") ?? "").trim();
      const { chat: currentChatBtn, task: currentTaskBtn } = findControls();

      if (
        (currentChatBtn && (btn === currentChatBtn || currentChatBtn.contains(btn))) ||
        jslog.startsWith(CHAT_VE_JSLOG_PREFIX) ||
        (btn.closest?.("chat-spark-toggle, [data-zero-state-composer-foot], [role='tablist']") && TASK_TOGGLE_CHAT.test(taskToggleName(btn)))
      ) {
        userOverrode = true;
        stopWatching();
        return;
      }

      if (
        (currentTaskBtn && (btn === currentTaskBtn || currentTaskBtn.contains(btn))) ||
        jslog.startsWith(TASK_VE_JSLOG_PREFIX) ||
        (btn.closest?.("chat-spark-toggle, [data-zero-state-composer-foot], [role='tablist']") && TASK_TOGGLE_TASK.test(taskToggleName(btn)))
      ) {
        // User explicitly selected Task; let it settle without marking override against Task.
        sessionSettled = true;
        settledToggleEl = currentTaskBtn ?? btn;
        stopWatching();
      }
    };

    const handleUserPointerDown = (e: Event) => {
      if (!e.isTrusted || clickingProgrammatically) return;
      const me = e as MouseEvent;
      if (typeof me.button === "number" && me.button !== 0) return;
      const target = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement ?? null;
      if (!target || isNewChatTriggerElement(target) || target.closest?.(TEMP_CHAT_TRIGGER_SEL)) return;
      handleModeToggleOverride(target);
    };

    const handleClick = (e: Event) => {
      if (clickingProgrammatically) return;
      const me = e as MouseEvent;
      if (typeof me.button === "number" && me.button !== 0) return;
      if (me.metaKey || me.ctrlKey || me.shiftKey || me.altKey) return;
      const target = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement ?? null;
      if (!target) return;

      // Accept both trusted user clicks and programmatic clicks from GG++ navigation helpers (e.g. BetterSidebar '+', RecentTopics 'New chat').
      if (isNewChatTriggerElement(target)) {
        triggerNewChatSession();
        return;
      }

      if (!e.isTrusted) return;

      if (target.closest?.(TEMP_CHAT_TRIGGER_SEL)) {
        ctx.setTimeout(() => tryEnable(), 80);
        ctx.setTimeout(() => tryEnable(), 260);
        return;
      }

      handleModeToggleOverride(target);
    };

    const handleComposerUserEdit = (e: Event) => {
      if (!e.isTrusted || clickingProgrammatically || isSilentComposerActive()) return;
      const r = gemini.route();
      if (!r.isHome || r.conversationId) return;
      const target = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement ?? null;
      if (!target) return;
      if (e.type === "change") {
        if (target instanceof HTMLInputElement && target.type === "file" && target.files?.length) {
          userTypedInSession = true;
        }
        return;
      }
      if (
        target.closest?.(
          "[data-chat-composer-dock], input-container, rich-textarea, [data-lexical-editor='true'], [contenteditable='true'], textarea",
        )
      ) {
        userTypedInSession = true;
      }
    };

    const handleUserKeyDown = (e: KeyboardEvent) => {
      if (!e.isTrusted) return;
      // Native Gemini binds Cmd+Shift+O / Ctrl+Shift+O (aria-keyshortcuts="Meta+Shift+O") to New Chat, including same-URL /app resets.
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && (e.key === "o" || e.key === "O" || e.code === "KeyO")) {
        triggerNewChatSession();
        return;
      }
      // Native Gemini Island UI binds Meta+. (or Ctrl+.) on Chat/Task tabs.
      if ((e.metaKey || e.ctrlKey) && e.key === ".") {
        const r = gemini.route();
        if (r.isHome && !r.conversationId) {
          userOverrode = true;
          stopWatching();
        }
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        handleClick(e);
      }
    };

    document.addEventListener("pointerdown", handleUserPointerDown, { capture: true, signal: ctx.signal });
    document.addEventListener("click", handleClick, { capture: true, signal: ctx.signal });
    document.addEventListener("keydown", handleUserKeyDown, { capture: true, signal: ctx.signal });
    document.addEventListener("input", handleComposerUserEdit, { capture: true, signal: ctx.signal });
    document.addEventListener("paste", handleComposerUserEdit, { capture: true, signal: ctx.signal });
    document.addEventListener("drop", handleComposerUserEdit, { capture: true, signal: ctx.signal });
    document.addEventListener("change", handleComposerUserEdit, { capture: true, signal: ctx.signal });
    document.addEventListener("compositionstart", handleComposerUserEdit, { capture: true, signal: ctx.signal });

    const DYNAMIC_TOGGLE_WATCH_SEL = `${gemini.SEL.sparkToggle}, [data-zero-state-composer-foot], [role='tablist'], button[jslog^='${TASK_VE_JSLOG_PREFIX}'], [role='tab'][jslog^='${TASK_VE_JSLOG_PREFIX}']`;

    ctx.cleanup(
      gemini.watch(
        `${DYNAMIC_TOGGLE_WATCH_SEL}, input-container, modular-zero-state, [data-chat-composer-dock], [data-chat-island-root]`,
        (el) => {
          const r = gemini.route();
          if (!r.isHome || r.conversationId) return;
          if (
            sessionSettled &&
            !userOverrode &&
            settledToggleEl &&
            !settledToggleEl.isConnected &&
            el !== settledToggleEl &&
            Boolean(el.matches?.(DYNAMIC_TOGGLE_WATCH_SEL))
          ) {
            beginSession();
            return;
          }
          if (!sessionSettled && !userOverrode) {
            ensureScopedObserver();
            scheduleTryEnable(32);
          }
        },
      ),
    );

    ctx.on("gemini:new-chat", () => {
      triggerNewChatSession();
    });

    ctx.on("gemini:route", ({ route, prev }) => {
      if (!route.isHome || route.conversationId) {
        sessionKey = "";
        stopWatching();
        return;
      }
      const prevHome = prev.isHome && !prev.conversationId;
      const prevKey = prevHome ? normalizeHomeSessionKey(prev.href) : "";
      const nextKey = normalizeHomeSessionKey(route.href);
      if (!prevHome || prevKey !== nextKey) {
        beginSession();
      } else if (!sessionSettled && !userOverrode) {
        ensureScopedObserver();
        scheduleTryEnable(32);
      }
    });

    ctx.cleanup(stopWatching);
    beginSession();
}

export default definePlugin({
  id: "preferTask",
  name: "PreferTask",
  description: "Select Task mode automatically whenever you start a new chat.",
  tags: ["Composer"],
  icon: I.sparkles,
  enabledByDefault: true,
  updated: "2026-12-22",
  dependencies: ["gemini"],
  start: startPreferTask,
});
