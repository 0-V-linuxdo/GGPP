import { isVisible } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { definePlugin } from "../../shims/types";
import type { GeminiApi } from "../gemini";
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

const SESSION_MAX_WATCH_MS = 4000;
const POST_MOUNT_SETTLE_MS = 1000;
const POST_CLICK_SETTLE_MS = 650;
const MIN_CLICK_INTERVAL_MS = 90;
const MAX_AUTO_CLICKS_PER_SESSION = 5;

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
    let userOverrode = false;
    let clickingProgrammatically = false;
    let hadTurnsOnHome = false;
    let wasTempChatOn = isTempChatActive(document);

    let scopedMo: MutationObserver | null = null;
    let scopedMoRoot: Node | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let expireTimer: ReturnType<typeof setTimeout> | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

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
      !!gemini.q(`${gemini.SEL.userQuery}, ${gemini.SEL.modelResponse}`) || gemini.isGenerating();

    const findControls = (): { chat: HTMLElement | null; task: HTMLElement | null; isSpark: boolean } => {
      const sparkTaskBtn =
        gemini.q(gemini.SEL.sparkTaskButton) ??
        gemini
          .qa(`${gemini.SEL.sparkToggle} button`)
          .find((el) => (el.getAttribute("jslog") ?? "").trim().startsWith(TASK_VE_JSLOG_PREFIX) || TASK_LABEL.test(`${el.innerText} ${el.getAttribute("aria-label") ?? ""}`)) ??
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
      if (scopedMo && scopedMoRoot === rootNode) return;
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
          if (t?.closest?.("#ggpp-layer, [data-lexical-editor='true'], [data-sidenav-island-root], side-navigation-content")) {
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
      userOverrode = false;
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
      ctx.setTimeout(() => {
        if (sessionEpoch === epochAtStart) tryEnable();
      }, 120);
      ctx.setTimeout(() => {
        if (sessionEpoch === epochAtStart) tryEnable();
      }, 320);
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
        beginSession();
        return;
      }
      hadTurnsOnHome = hasTurns;
      if (hasTurns) {
        sessionSettled = true;
        stopWatching();
        return;
      }

      if (sessionSettled || userOverrode) {
        stopWatching();
        return;
      }

      // If the user has already started typing a draft before Task mode settled, never flip modes underneath them.
      const editorHasText = gemini.editorText().trim().length > 0;
      if (editorHasText) {
        userOverrode = true;
        stopWatching();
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

    const handleUserPointerOrClick = (e: Event) => {
      if (!e.isTrusted || clickingProgrammatically) return;
      const target = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement ?? null;
      if (!target) return;

      if (isNewChatTriggerElement(target)) {
        // Defer one tick so route/DOM updates from the click begin, then open a fresh home session even if href stayed /app.
        ctx.setTimeout(() => beginSession(), 0);
        return;
      }

      if (target.closest?.(TEMP_CHAT_TRIGGER_SEL)) {
        ctx.setTimeout(() => tryEnable(), 80);
        ctx.setTimeout(() => tryEnable(), 260);
        return;
      }

      const r = gemini.route();
      if (!r.isHome || r.conversationId) return;

      const btn = target.closest?.("button, [role='tab'], [role='button'], [role='radio']") as HTMLElement | null;
      if (!btn) return;
      const jslog = (btn.getAttribute("jslog") ?? "").trim();
      const { chat: currentChatBtn, task: currentTaskBtn } = findControls();

      if (
        (currentChatBtn && (btn === currentChatBtn || currentChatBtn.contains(btn))) ||
        jslog.startsWith(CHAT_VE_JSLOG_PREFIX) ||
        (btn.closest?.("chat-spark-toggle, [data-zero-state-composer-foot]") && TASK_TOGGLE_CHAT.test(taskToggleName(btn)))
      ) {
        userOverrode = true;
        stopWatching();
        return;
      }

      if (
        (currentTaskBtn && (btn === currentTaskBtn || currentTaskBtn.contains(btn))) ||
        jslog.startsWith(TASK_VE_JSLOG_PREFIX) ||
        (btn.closest?.("chat-spark-toggle, [data-zero-state-composer-foot]") && TASK_TOGGLE_TASK.test(taskToggleName(btn)))
      ) {
        // User explicitly selected Task; let it settle without marking override against Task.
        sessionSettled = true;
        stopWatching();
      }
    };

    const handleUserKeyDown = (e: KeyboardEvent) => {
      if (!e.isTrusted) return;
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
        handleUserPointerOrClick(e);
      }
    };

    document.addEventListener("pointerdown", handleUserPointerOrClick, { capture: true, signal: ctx.signal });
    document.addEventListener("click", handleUserPointerOrClick, { capture: true, signal: ctx.signal });
    document.addEventListener("keydown", handleUserKeyDown, { capture: true, signal: ctx.signal });

    ctx.cleanup(
      gemini.watch(
        `${gemini.SEL.sparkToggle}, [data-zero-state-composer-foot], input-container, modular-zero-state, [data-chat-composer-dock], [data-chat-island-root]`,
        () => {
          const r = gemini.route();
          if (r.isHome && !r.conversationId && !sessionSettled && !userOverrode) {
            ensureScopedObserver();
            scheduleTryEnable(40);
          }
        },
      ),
    );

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
        scheduleTryEnable(40);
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
  updated: "2026-12-18",
  dependencies: ["gemini"],
  start: startPreferTask,
});
