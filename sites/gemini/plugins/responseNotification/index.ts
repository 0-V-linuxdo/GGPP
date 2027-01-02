import { definePlugin } from "../../shims/types";
import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import { preview } from "../../../../src/lib/text";
import type { GeminiApi, ResponseEvent } from "../gemini";
import {
  findSidebarRowForConversation,
  hasActiveThinkingOrToolCall,
  hasCompletedSubagentsAwaitingReply,
  hasRunningSubagents,
  isSubagentWaitSentinelText,
  normalizeConversationId,
  responseHasFinalChrome,
  responseIsTrulyFinalized,
  readRelayConversationState,
  rowShowsGeneratingActivity,
  rowShowsNativeSpinner,
  sameConversationId,
} from "../gemini/generationState";
import type { UiApi } from "../ui";
import { sanitizeTopicPreviewText } from "../recentTopics";
import { readCrossTabConvStatusSnapshot } from "../chatListStatus/crossTabStatusBus";
import {
  createMultiTabNotifyBus,
  FOCUSED_TAB_YIELD_MS,
  isCurrentTabFocused,
  isCurrentTabVisible,
} from "../completeToast/multiTabBus";

/** A chime and/or a system notification when Gemini finishes a reply. */

const SUBAGENT_STATUS_NOISE_RE =
  /(?:\b\d+(?:\s*(?:of|\/)\s*\d+)?\s+subagents?\s+(?:running|in\s+progress|completed|complete|done|finished)\b|\ball\s+subagents?\s+(?:completed|complete|done|finished)\b|(?:所有|全部|\d+\s*(?:\/\s*\d+)?\s*[个個]?)?子(?:代理|任务|任務)(?:程式|人)?(?:正在[运運]行|[运運]行中|已?完成|全部完成))/gi;

function sanitizeNotificationDedupSample(raw: string, maxLen = 64): string {
  return raw.replace(SUBAGENT_STATUS_NOISE_RE, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export type NotificationWaitMode = "full" | "turn";

export function normalizeNotificationWaitMode(v: unknown): NotificationWaitMode {
  return v === "turn" ? "turn" : "full";
}

export default definePlugin({
  id: "responseNotification",
  name: "ResponseNotification",
  description: "Play a sound and show a system notification when Gemini finishes a reply.",
  tags: ["Notifications"],
  icon: I.bell,
  updated: "2026-12-26",
  liveSettings: true,
  dependencies: ["gemini", "ui"],
  settings: {
    waitMode: {
      type: "select",
      label: "Notify timing",
      description:
        "Choose whether sound and system notifications wait for full multi-step subagent synthesis completion or fire right after each reply ends.",
      default: "full",
      options: [
        { label: "Wait for full completion (incl. subagent synthesis)", value: "full" },
        { label: "Notify after current reply only", value: "turn" },
      ],
    },
    sound: { type: "boolean", label: "Sound", description: "Play a notification sound.", default: true },
    soundUrl: {
      type: "string",
      label: "Custom sound URL",
      description: "Leave empty for the built-in chime.",
      placeholder: "https://example.com/sound.mp3",
      default: "",
      showIf: (v) => !!v.sound,
    },
    volume: { type: "number", label: "Volume", default: 50, min: 0, max: 100, slider: true, unit: "%", showIf: (v) => !!v.sound },
    browserNotification: { type: "boolean", label: "System notification", description: "Show a browser notification.", default: true },
    requireInteraction: {
      type: "boolean",
      label: "Keep until dismissed",
      description: "Keep system notifications open until clicked or dismissed (where supported by browser/OS).",
      default: false,
      showIf: (v) => !!v.browserNotification,
    },
    onlyWhenHidden: { type: "boolean", label: "Only when hidden", description: "Only notify when the tab is in the background.", default: true },
  },
  start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    const waitMode = (): NotificationWaitMode => normalizeNotificationWaitMode(ctx.settings.waitMode);
    const notified = new Set<string>();
    let audio: AudioContext | null = null;
    let gestured = false;
    let lastChimeAt = 0;
    let cachedWavChimeUri: string | null = null;
    let cachedWavIsObjectUrl = false;

    const hasUserActivation = (): boolean =>
      Boolean(
        gestured ||
          (typeof navigator !== "undefined" &&
            (navigator as { userActivation?: { hasBeenActive?: boolean } }).userActivation?.hasBeenActive),
      );

    const isTabInBackground = (): boolean =>
      Boolean(
        document.hidden ||
          (typeof document.hasFocus === "function" && !document.hasFocus()),
      );

    const getBuiltInChimeWavUri = (): string => {
      if (cachedWavChimeUri) return cachedWavChimeUri;
      const sampleRate = 22050;
      const durationSec = 0.67;
      const numSamples = Math.floor(sampleRate * durationSec);
      const buf = new ArrayBuffer(44 + numSamples * 2);
      const view = new DataView(buf);
      const writeAscii = (offset: number, str: string) => {
        for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
      };
      writeAscii(0, "RIFF");
      view.setUint32(4, 36 + numSamples * 2, true);
      writeAscii(8, "WAVE");
      writeAscii(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeAscii(36, "data");
      view.setUint32(40, numSamples * 2, true);
      const notes: ReadonlyArray<readonly [number, number]> = [
        [880, 0],
        [1318.5, 0.12],
      ];
      for (let s = 0; s < numSamples; s++) {
        const t = s / sampleRate;
        let sample = 0;
        for (const [freq, start] of notes) {
          const dt = t - start;
          if (dt < 0 || dt > 0.55) continue;
          const env =
            dt <= 0.02
              ? 0.25 * (dt / 0.02)
              : 0.25 * Math.pow(0.0001 / 0.25, Math.min(1, (dt - 0.02) / 0.48));
          sample += Math.sin(2 * Math.PI * freq * dt) * env;
        }
        const clamped = Math.max(-1, Math.min(1, sample));
        view.setInt16(44 + s * 2, Math.round(clamped * 32767), true);
      }
      // Gemini's production CSP `media-src` allows `blob:` while blocking `data:` media URIs!
      if (typeof Blob === "function" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        try {
          cachedWavChimeUri = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
          cachedWavIsObjectUrl = true;
          return cachedWavChimeUri;
        } catch {
          /* fall back to data URI in minimal test environments */
        }
      }
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 2048) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 2048));
      }
      cachedWavChimeUri = `data:audio/wav;base64,${btoa(bin)}`;
      return cachedWavChimeUri;
    };

    const unlockAudio = () => {
      if (typeof AudioContext === "undefined") return;
      try {
        audio ??= new AudioContext();
        if (audio.state === "suspended" && typeof audio.resume === "function") {
          void audio.resume().catch(() => {});
        }
      } catch {}
    };

    const onGesture = () => {
      gestured = true;
      if (ctx.settings.sound) unlockAudio();
      if (ctx.settings.browserNotification && "Notification" in window && Notification.permission === "default") {
        void Notification.requestPermission();
      }
    };
    for (const ev of ["pointerdown", "keydown", "touchstart"]) {
      window.addEventListener(ev, onGesture, { capture: true, passive: true, signal: ctx.signal });
    }
    const rememberNotifiedKey = (k: string | null | undefined) => {
      if (!k) return;
      if (notified.size >= 120) {
        const oldest = notified.values().next().value;
        if (oldest !== undefined) notified.delete(oldest);
      }
      notified.add(k);
    };
    const canPlaySoundInCurrentTab = (): boolean =>
      Boolean(
        ctx.settings.sound &&
          hasUserActivation() &&
          ((!audio && typeof AudioContext !== "undefined" && !document.hidden) ||
            (audio && audio.state !== "suspended")),
      );
    const pendingAudioYieldTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const multiTabBus = createMultiTabNotifyBus({
      signal: ctx.signal,
      onMessage: (msg) => {
        if (ctx.signal?.aborted) return;
        if (msg.type === "notif:complete") {
          const curCid = gemini.route().conversationId;
          const isSameActiveConv =
            Boolean(msg.conversationId && curCid && sameConversationId(msg.conversationId, curCid));
            const peerXtabForBus = readCrossTabConvStatusSnapshot(msg.conversationId, Date.now(), {
              excludeOwnTab: true,
            });
            if (
              waitMode() === "full" &&
              peerXtabForBus &&
              (peerXtabForBus.state === "live" || peerXtabForBus.awaitingSynthesis)
            ) {
              return;
            }
          if (isSameActiveConv) {
            const mode = waitMode();
            const activeBusy =
              mode === "turn"
                ? (typeof gemini.isReplyStreaming === "function" ? gemini.isReplyStreaming() : gemini.isGenerating())
                : (gemini.isGenerating() ||
                  Boolean(gemini.isAwaitingSubagentSynthesis?.()) ||
                  hasRunningSubagents(document, gemini.SEL?.modelResponse, {
                    turnSel: gemini.SEL?.conversationTurn,
                    userSel: gemini.SEL?.userQuery,
                    hasPromptContent: gemini.hasUserPromptContent,
                  }) ||
                  hasCompletedSubagentsAwaitingReply(document, {
                    modelSel: gemini.SEL?.modelResponse,
                    turnSel: gemini.SEL?.conversationTurn,
                    userSel: gemini.SEL?.userQuery,
                    hasPromptContent: gemini.hasUserPromptContent,
                    actionsSel: gemini.SEL?.responseActions,
                    errorSel: gemini.SEL?.error,
                    awaitingSynthesis: Boolean(gemini.isAwaitingSubagentSynthesis?.()),
                  }));
            if (activeBusy) return;
            if (ctx.settings.onlyWhenHidden && !isTabInBackground()) {
              rememberNotifiedKey(msg.dedupKey);
              rememberNotifiedKey(msg.turnKey);
              return;
            }
          }
          const alreadySeen = notified.has(msg.dedupKey) || Boolean(msg.turnKey && notified.has(msg.turnKey));
          if (alreadySeen) {
            rememberNotifiedKey(msg.dedupKey);
            rememberNotifiedKey(msg.turnKey);
            return;
          }
          if (!msg.needsAudio || !ctx.settings.sound || !hasUserActivation()) {
            rememberNotifiedKey(msg.dedupKey);
            rememberNotifiedKey(msg.turnKey);
            return;
          }
          if (!isCurrentTabVisible()) {
            return;
          }
          const deliverRelayAudio = () => {
            pendingAudioYieldTimers.delete(msg.dedupKey);
            if (ctx.signal?.aborted || !isCurrentTabVisible() || !hasUserActivation() || !ctx.settings.sound) return;
            if (notified.has(msg.dedupKey) || Boolean(msg.turnKey && notified.has(msg.turnKey))) return;
            rememberNotifiedKey(msg.dedupKey);
            rememberNotifiedKey(msg.turnKey);
            play();
            multiTabBus.publish({
              type: "notif:audio-played",
              dedupKey: msg.dedupKey,
              turnKey: msg.turnKey ?? null,
            });
          };
          if (isCurrentTabFocused()) {
            deliverRelayAudio();
          } else if (!pendingAudioYieldTimers.has(msg.dedupKey)) {
            const t = setTimeout(deliverRelayAudio, FOCUSED_TAB_YIELD_MS);
            (t as { unref?: () => void }).unref?.();
            pendingAudioYieldTimers.set(msg.dedupKey, t);
          }
          return;
        }
        if (msg.type === "notif:audio-played") {
          const pendingTimer = pendingAudioYieldTimers.get(msg.dedupKey);
          if (pendingTimer !== undefined) {
            clearTimeout(pendingTimer);
            pendingAudioYieldTimers.delete(msg.dedupKey);
          }
          rememberNotifiedKey(msg.dedupKey);
          rememberNotifiedKey(msg.turnKey);
          return;
        }
        if (msg.type === "notif:cancel") {
          const normCancel = normalizeConversationId(msg.conversationId) ?? msg.conversationId;
          if (!normCancel) return;
          for (const [dk, timer] of [...pendingAudioYieldTimers.entries()]) {
            if (dk.includes(normCancel)) {
              clearTimeout(timer);
              pendingAudioYieldTimers.delete(dk);
            }
          }
          for (const k of [...notified]) {
            if (k.startsWith(`full:${normCancel}:t:`)) {
              notified.delete(k);
            }
          }
        }
      },
    });
    ctx.cleanup(() => {
      for (const t of pendingAudioYieldTimers.values()) clearTimeout(t);
      pendingAudioYieldTimers.clear();
      multiTabBus.close();
      void audio?.close();
      if (cachedWavIsObjectUrl && cachedWavChimeUri && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        try {
          URL.revokeObjectURL(cachedWavChimeUri);
        } catch {
          /* ignore */
        }
      }
      cachedWavChimeUri = null;
      cachedWavIsObjectUrl = false;
    });

    function playWavChimeFallback(onFallbackFailed?: () => void): boolean {
      if (typeof Audio !== "function") {
        onFallbackFailed?.();
        return false;
      }
      const now = Date.now();
      if (now - lastChimeAt < 1000) return true;
      try {
        const el = new Audio(getBuiltInChimeWavUri());
        el.volume = Math.max(0, Math.min(1, ctx.settings.volume / 100));
        const p = el.play();
        if (p && typeof p.then === "function") {
          lastChimeAt = now;
          p.catch(() => {
            if (lastChimeAt === now) lastChimeAt = 0;
            onFallbackFailed?.();
          });
          return true;
        }
        lastChimeAt = now;
        return true;
      } catch {
        onFallbackFailed?.();
        return false;
      }
    }

    function chime(onSuspendedBlocked?: () => void): boolean {
      const requestedAt = Date.now();
      if (requestedAt - lastChimeAt < 1000) return true;
      if (typeof AudioContext === "function") {
        try {
          audio ??= new AudioContext();
        } catch {
          audio = null;
        }
      }
      const scheduleNotes = () => {
        if (!audio || ctx.signal.aborted) return;
        // Never fire a stale chime if audio.resume() only resolved later on a chat-switch click.
        if (Date.now() - requestedAt > 2000) return;
        if (audio.state === "suspended") return;
        const now = Date.now();
        if (now - lastChimeAt < 1000) return;
        lastChimeAt = now;
        const vol = ctx.settings.volume / 100;
        const t = audio.currentTime;
        for (const [i, freq] of [880, 1318.5].entries()) {
          const osc = audio.createOscillator();
          const gain = audio.createGain();
          osc.type = "sine";
          osc.frequency.value = freq;
          const start = t + i * 0.12;
          gain.gain.setValueAtTime(0, start);
          gain.gain.linearRampToValueAtTime(0.25 * vol, start + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.5);
          osc.connect(gain).connect(audio.destination);
          osc.start(start);
          osc.stop(start + 0.55);
        }
      };
      if (!audio) {
        return playWavChimeFallback(onSuspendedBlocked);
      }
      if (audio.state === "suspended" && typeof audio.resume === "function") {
        // In hidden background tabs, Chromium blocks WebAudio `AudioContext.resume()` until foregrounded,
        // whereas `HTMLAudioElement` PCM WAV data-URI playback succeeds immediately even when all tabs are hidden!
        const wavStarted = playWavChimeFallback(() => {
          void audio?.resume().then(scheduleNotes).catch(() => {
            onSuspendedBlocked?.();
          });
        });
        if (!wavStarted) {
          void audio.resume().then(scheduleNotes).catch(() => {});
        }
        return wavStarted;
      }
      scheduleNotes();
      return true;
    }

    function play(onBlocked?: () => void): boolean {
      if (!hasUserActivation()) {
        onBlocked?.();
        return false;
      }
      const url = ctx.settings.soundUrl.trim();
      if (!url) return chime(onBlocked);
      if (typeof Audio !== "function") return chime(onBlocked);
      const el = new Audio(url);
      el.volume = ctx.settings.volume / 100;
      const p = el.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          chime(onBlocked);
        });
      }
      return true;
    }

    function notify(e: ResponseEvent) {
      if (!ctx.settings.browserNotification) return;
      const lang = (document.documentElement?.lang || navigator.language || "").toLowerCase();
      const fallbackBody = /^zh-(?:tw|hk|mo|hant)/.test(lang)
        ? "回覆已完成。"
        : lang.startsWith("zh")
          ? "回复已完成。"
          : "Response complete.";
      const cleanCid = normalizeConversationId(e.conversationId);
      const normCid = cleanCid ?? e.conversationId ?? "new";
      const cleanBody = sanitizeTopicPreviewText(e.text ?? "", 140) || preview(e.text ?? "", 140) || fallbackBody;
      const notifTitle = e.title && e.title !== "Gemini" ? e.title : "Gemini";
      const iconUrl = "https://www.gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_f94943af3be039176192d.png";
      const activateTab = () => {
        try {
          window.focus?.();
        } catch {
          /* ignore */
        }
        if (cleanCid && !sameConversationId(cleanCid, gemini.route().conversationId)) {
          gemini.navigate(`${gemini.newChatUrl()}/${cleanCid}`);
        }
      };
      if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
        try {
          const n = new Notification(notifTitle, {
            body: cleanBody,
            icon: iconUrl,
            tag: `ggpp-${normCid}`,
            ...(ctx.settings.requireInteraction ? { requireInteraction: true } : {}),
          });
          n.onclick = () => {
            activateTab();
            n.close();
          };
          return;
        } catch {
          /* fall through to GM_notification fallback */
        }
      }
      const gmGlobal = globalThis as unknown as {
        GM_notification?: (details: {
          title?: string;
          text: string;
          image?: string;
          tag?: string;
          silent?: boolean;
          onclick?: () => void;
        }) => void;
        GM?: {
          notification?: (details: {
            title?: string;
            text: string;
            image?: string;
            tag?: string;
            silent?: boolean;
            onclick?: () => void;
          }) => void;
        };
      };
      const gmNotify =
        typeof gmGlobal.GM_notification === "function"
          ? gmGlobal.GM_notification
          : typeof gmGlobal.GM?.notification === "function"
            ? gmGlobal.GM.notification.bind(gmGlobal.GM)
            : null;
      if (gmNotify) {
        try {
          gmNotify({
            title: notifTitle,
            text: cleanBody,
            image: iconUrl,
            tag: `ggpp-${normCid}`,
            silent: true,
            onclick: activateTab,
          });
        } catch {
          /* ignore userscript bridge errors */
        }
      }
    }

    const findSidebarRow = (id: string | null | undefined): Element | null => {
      if (!id || typeof gemini.qa !== "function" || !gemini.SEL?.conversationRow) return null;
      return findSidebarRowForConversation(
        gemini.qa(gemini.SEL.conversationRow),
        id,
        gemini.SEL.conversationLink,
      );
    };

    const pendingRetries = new Map<string, ReturnType<typeof setTimeout>>();
    const clearPendingRetry = (convId: string | null | undefined) => {
      const key = normalizeConversationId(convId) ?? convId;
      if (!key) return;
      const t = pendingRetries.get(key);
      if (t !== undefined) {
        clearTimeout(t);
        pendingRetries.delete(key);
      }
    };
    ctx.cleanup(() => {
      for (const t of pendingRetries.values()) clearTimeout(t);
      pendingRetries.clear();
    });
    const cancelPrematureSubagentNotification = (rawCid: string | null | undefined, broadcast: boolean) => {
      clearPendingRetry(rawCid);
      const normCid = normalizeConversationId(rawCid) ?? rawCid;
      if (!normCid) return;
      for (const [dk, timer] of [...pendingAudioYieldTimers.entries()]) {
        if (dk.includes(normCid)) {
          clearTimeout(timer);
          pendingAudioYieldTimers.delete(dk);
        }
      }
      for (const k of [...notified]) {
        if (k.startsWith(`full:${normCid}:t:`)) {
          notified.delete(k);
        }
      }
      if (broadcast) {
        multiTabBus.publish({ type: "notif:cancel", conversationId: normCid });
      }
    };
    ctx.on("gemini:response-start", (e?: ResponseEvent) => {
      clearPendingRetry(e?.conversationId ?? gemini.route().conversationId);
    });
    ctx.on("gemini:stream-start", (e?: ResponseEvent) => {
      clearPendingRetry(e?.conversationId);
    });
    ctx.on("net:subagent-launch", (e?: { conversationId?: string | null }) => {
      if (waitMode() === "full") {
        cancelPrematureSubagentNotification(e?.conversationId ?? gemini.route().conversationId, true);
      }
    });
    ctx.on("gemini:generating", (on: boolean) => {
      if (on && waitMode() === "full" && Boolean(gemini.isAwaitingSubagentSynthesis?.())) {
        cancelPrematureSubagentNotification(gemini.route().conversationId, true);
      }
    });

    const RETRY_MO_THROTTLE_MS = 180;
    const pendingDeliverers = new Map<string, () => boolean>();
    let retryMo: MutationObserver | null = null;
    let retryMoTimer: ReturnType<typeof setTimeout> | undefined;
    let retryMoObservingBody = false;
    let observedRetryRows = new WeakSet<Node>();

    const stopRetryObserverIfIdle = () => {
      if (pendingDeliverers.size === 0) {
        if (retryMoTimer !== undefined) {
          clearTimeout(retryMoTimer);
          retryMoTimer = undefined;
        }
        if (retryMo) {
          retryMo.disconnect();
          retryMo = null;
          retryMoObservingBody = false;
          observedRetryRows = new WeakSet<Node>();
        }
      }
    };

    const flushPendingDeliverers = () => {
      retryMoTimer = undefined;
      if (ctx.signal.aborted || pendingDeliverers.size === 0) {
        stopRetryObserverIfIdle();
        return;
      }
      for (const [convId, deliver] of [...pendingDeliverers]) {
        if (deliver()) {
          pendingDeliverers.delete(convId);
          clearPendingRetry(convId);
        }
      }
      stopRetryObserverIfIdle();
    };

    const isSidebarMutation = (mutations: MutationRecord[]): boolean => {
      const rowSel = gemini.SEL?.conversationRow;
      if (!rowSel) return true;
      for (const m of mutations) {
        const t = m.target;
        if (t instanceof Element && (t.matches(rowSel) || t.closest(rowSel) || t.querySelector?.(rowSel))) {
          return true;
        }
        for (const n of m.addedNodes) {
          if (n instanceof Element && (n.matches(rowSel) || n.closest(rowSel) || n.querySelector?.(rowSel))) {
            return true;
          }
        }
        for (const n of m.removedNodes) {
          if (n instanceof Element && (n.matches(rowSel) || n.querySelector?.(rowSel))) {
            return true;
          }
        }
      }
      return false;
    };

    const ensureRetryObserver = (convId?: string) => {
      if (typeof MutationObserver === "undefined") return;
      const targetRow = convId ? findSidebarRow(convId) : null;
      const canObserveRow = !!targetRow && typeof Node !== "undefined" && targetRow instanceof Node;
      if (!canObserveRow && !document.body) return;

      if (!retryMo) {
        retryMo = new MutationObserver((mutations) => {
          if (ctx.signal.aborted || pendingDeliverers.size === 0) {
            stopRetryObserverIfIdle();
            return;
          }
          if (retryMoObservingBody && !isSidebarMutation(mutations)) return;
          if (retryMoTimer !== undefined) return;
          retryMoTimer = setTimeout(flushPendingDeliverers, RETRY_MO_THROTTLE_MS);
          (retryMoTimer as { unref?: () => void }).unref?.();
        });
      }

      const opts: MutationObserverInit = {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "aria-hidden", "hidden", "aria-busy"],
      };
      try {
        if (canObserveRow) {
          if (!retryMoObservingBody && !observedRetryRows.has(targetRow)) {
            retryMo.observe(targetRow, opts);
            observedRetryRows.add(targetRow);
          }
        } else if (!retryMoObservingBody && document.body) {
          retryMo.observe(document.body, opts);
          retryMoObservingBody = true;
        }
      } catch {
        retryMo?.disconnect();
        retryMo = null;
        retryMoObservingBody = false;
        observedRetryRows = new WeakSet<Node>();
      }
    };
    ctx.cleanup(() => {
      pendingDeliverers.clear();
      if (retryMoTimer !== undefined) {
        clearTimeout(retryMoTimer);
        retryMoTimer = undefined;
      }
      retryMo?.disconnect();
      retryMo = null;
      retryMoObservingBody = false;
      observedRetryRows = new WeakSet<Node>();
    });

    const scheduleSpinnerRetry = (rawConvId: string, deliver: () => boolean, attempt = 0) => {
      const convId = normalizeConversationId(rawConvId) ?? rawConvId;
      clearPendingRetry(convId);
      const stillActivelyRunning =
        rowShowsGeneratingActivity(findSidebarRow(convId), convId) ||
        Boolean(gemini.isAwaitingSubagentSynthesis?.(convId));
      const maxAttempts = stillActivelyRunning ? 6000 : 600;
      if (attempt >= maxAttempts) {
        pendingDeliverers.delete(convId);
        stopRetryObserverIfIdle();
        return;
      }
      pendingDeliverers.set(convId, deliver);
      ensureRetryObserver(convId);
      const timer = setTimeout(() => {
        pendingRetries.delete(convId);
        if (ctx.signal.aborted) return;
        if (deliver()) {
          pendingDeliverers.delete(convId);
          stopRetryObserverIfIdle();
        } else {
          scheduleSpinnerRetry(convId, deliver, attempt + 1);
        }
      }, 300);
      (timer as { unref?: () => void }).unref?.();
      pendingRetries.set(convId, timer);
    };

    // When the active chat's final <model-response> already mounted .response-actions / .error / .info-content
    // and generation/subagent checks are clear, the on-screen DOM is authoritative — do not block on a lagging sidebar spinner.
    const hasFinalizedActiveResponseDom = (): boolean => {
      if (typeof gemini.qa !== "function" || !gemini.SEL?.modelResponse) return false;
      const responses = gemini.qa(gemini.SEL.modelResponse);
      const last = responses[responses.length - 1];
      if (!last || typeof last.querySelector !== "function") return false;
      return responseIsTrulyFinalized(
        last,
        gemini.SEL.responseActions,
        gemini.SEL.error,
        gemini.SEL.conversationTurn,
      );
    };

    const readLatestActiveResponseText = (): string => {
      if (typeof gemini.qa !== "function" || !gemini.SEL?.modelResponse) return "";
      const responses = gemini.qa(gemini.SEL.modelResponse);
      const last = responses[responses.length - 1];
      if (!last) return "";
      return (gemini.messageText?.(last, "model") ?? last.textContent ?? "").trim();
    };

    const tryNotifyResponseEnd = (e: ResponseEvent & { away?: boolean }, allowRetry: boolean): boolean => {
      if (e.error || e.interrupted) return true;
      const mode = waitMode();
      if (mode === "full" && e.workflowComplete === false) return true;
      if (mode === "turn" && e.replyTurnAlreadyEnded) return true;
      const curId = gemini.route().conversationId;
      const isActive = !e.away && (e.conversationId == null || sameConversationId(e.conversationId, curId));
      if (mode === "full") {
        if (isActive && (gemini.isGenerating() || Boolean(gemini.isAwaitingSubagentSynthesis?.()))) return true;
        if (!isActive && e.conversationId && Boolean(gemini.isAwaitingSubagentSynthesis?.(e.conversationId))) {
          if (allowRetry) {
            scheduleSpinnerRetry(e.conversationId, () => tryNotifyResponseEnd(e, false));
          }
          return false;
        }
        const queueSvc = ctx.tryUse?.<{ hasPendingAutoSend?: (cid?: string | null) => boolean }>("betterQueue");
        if (queueSvc?.hasPendingAutoSend?.(e.conversationId ?? curId)) return true;
      } else {
        const turnStreaming =
          typeof gemini.isReplyStreaming === "function" ? gemini.isReplyStreaming() : gemini.isGenerating();
        if (isActive && turnStreaming) return true;
      }
      const trimmedText = (e.text ?? "").trim();
      if (isSubagentWaitSentinelText(trimmedText)) return true;
      const peerXtabForEnd = e.conversationId
        ? readCrossTabConvStatusSnapshot(e.conversationId, Date.now(), { excludeOwnTab: true })
        : null;
      const rowSpinning =
        (!!e.conversationId && rowShowsGeneratingActivity(findSidebarRow(e.conversationId), e.conversationId)) ||
        Boolean(mode === "full" && !isActive && peerXtabForEnd && (peerXtabForEnd.state === "live" || peerXtabForEnd.awaitingSynthesis));
      if (isActive && mode === "full") {
        const subagentsRunning = hasRunningSubagents(document, gemini.SEL?.modelResponse, {
          turnSel: gemini.SEL?.conversationTurn,
          userSel: gemini.SEL?.userQuery,
          hasPromptContent: gemini.hasUserPromptContent,
        });
        if (subagentsRunning) return true;
        const subagentsAwaiting = hasCompletedSubagentsAwaitingReply(document, {
          modelSel: gemini.SEL?.modelResponse,
          turnSel: gemini.SEL?.conversationTurn,
          userSel: gemini.SEL?.userQuery,
          hasPromptContent: gemini.hasUserPromptContent,
          actionsSel: gemini.SEL?.responseActions,
          errorSel: gemini.SEL?.error,
          awaitingSynthesis: Boolean(gemini.isAwaitingSubagentSynthesis?.()),
          rowHasNativeSpinner: rowSpinning,
        });
        if (subagentsAwaiting) return true;
      }
      if (
        !trimmedText &&
        isActive &&
        hasActiveThinkingOrToolCall(
          document,
          gemini.SEL?.modelResponse,
          gemini.SEL?.responseActions,
          gemini.SEL?.error,
          gemini.SEL?.conversationTurn,
        )
      ) {
        return true;
      }
      // Foreground DOM actions only apply to the active conversation — never let a finalized
      // foreground chat bypass a still-spinning background conversation's sidebar spinner.
      const finalizedOnScreen = isActive && hasFinalizedActiveResponseDom();
      if (!finalizedOnScreen && rowSpinning && mode === "full") {
        if (allowRetry && e.conversationId) {
          scheduleSpinnerRetry(e.conversationId, () => tryNotifyResponseEnd(e, false));
        }
        return false;
      }
      clearPendingRetry(e.conversationId);
      const normCid = normalizeConversationId(e.conversationId) ?? e.conversationId;
      const textSample = sanitizeNotificationDedupSample(trimmedText, 64);
      const anchorTs = mode === "full" ? (e.workflowStartedAt ?? e.startedAt) : (e.turnStartedAt ?? e.startedAt);
      const turnKey = normCid && anchorTs ? `${mode}:${normCid}:t:${anchorTs}` : null;
      const convTextKey = normCid && textSample.length >= 8 ? `${mode}:ct:${normCid}:${textSample}` : null;
      const rawKey =
        e.responseId && textSample
          ? `${e.responseId}:${textSample}`
          : (e.responseId ??
            `${normCid ?? "new"}:${textSample || (anchorTs ? `t:${anchorTs}` : String(Date.now()))}`);
      const key = `${mode}:${rawKey}`;
      if (ctx.settings.onlyWhenHidden && !isTabInBackground()) return true;
      if (
        notified.has(key) ||
        (turnKey && notified.has(turnKey)) ||
        (convTextKey && notified.has(convTextKey))
      ) {
        return true;
      }
      rememberNotifiedKey(key);
      rememberNotifiedKey(turnKey);
      rememberNotifiedKey(convTextKey);
      let relayPublished = false;
      const publishCompletion = (needsAudio: boolean) => {
        if (relayPublished && !needsAudio) return;
        relayPublished = true;
        multiTabBus.publish({
          type: "notif:complete",
          dedupKey: key,
          turnKey,
          conversationId: normCid ?? null,
          title: e.title || "Gemini",
          text: trimmedText.slice(0, 200),
          needsAudio,
        });
      };
      if (ctx.settings.sound) {
        const startedHere = play(() => publishCompletion(true));
        publishCompletion(!startedHere);
      } else {
        publishCompletion(false);
      }
      notify(e);
      return true;
    };

    const tryNotifyElsewhere = (e: ResponseEvent & { away?: boolean }, allowRetry: boolean): boolean => {
      if (e.error || e.interrupted || !e.conversationId) return true;
      const mode = waitMode();
      if (mode === "full" && e.workflowComplete === false) return true;
      const isCurrent = !e.away && sameConversationId(e.conversationId, gemini.route().conversationId);
      const isBusyForMode =
        mode === "turn"
          ? (typeof gemini.isReplyStreaming === "function" ? gemini.isReplyStreaming() : gemini.isGenerating())
          : (gemini.isGenerating() || Boolean(gemini.isAwaitingSubagentSynthesis?.()));
      if (isCurrent && isBusyForMode) return true;
      if (mode === "full") {
        const queueSvc = ctx.tryUse?.<{ hasPendingAutoSend?: (cid?: string | null) => boolean }>("betterQueue");
        if (queueSvc?.hasPendingAutoSend?.(e.conversationId)) return true;
      }
      const _r = findSidebarRow(e.conversationId);
      const _rs = readRelayConversationState(_r, e.conversationId);
      if (_rs === "failed") {
        clearPendingRetry(e.conversationId);
        return true;
      }
      const _xtab = readCrossTabConvStatusSnapshot(e.conversationId, Date.now(), { excludeOwnTab: true });
      if (
        (_rs === "running" ||
          rowShowsGeneratingActivity(_r, e.conversationId) ||
          Boolean(gemini.isAwaitingSubagentSynthesis?.(e.conversationId)) ||
          Boolean(_xtab && (_xtab.state === "live" || _xtab.awaitingSynthesis))) &&
        mode === "full"
      ) {
        if (allowRetry) {
          scheduleSpinnerRetry(e.conversationId, () => tryNotifyElsewhere(e, false));
        }
        return false;
      }
      clearPendingRetry(e.conversationId);
      if (ctx.settings.onlyWhenHidden && !isTabInBackground()) return true;
      const normCid = normalizeConversationId(e.conversationId) ?? e.conversationId;
      const anchorTs = mode === "full" ? (e.workflowStartedAt ?? e.startedAt) : (e.turnStartedAt ?? e.startedAt);
      const turnKey = normCid && anchorTs ? `${mode}:${normCid}:t:${anchorTs}` : null;
      const textSample = sanitizeNotificationDedupSample((e.text ?? "").trim(), 64);
      const convTextKey = normCid && textSample.length >= 8 ? `${mode}:ct:${normCid}:${textSample}` : null;
      const rawKey =
        e.responseId && textSample
          ? `${e.responseId}:${textSample}`
          : (e.responseId ?? `${normCid}:${textSample || (anchorTs ? `t:${anchorTs}` : "elsewhere")}`);
      const key = `${mode}:${rawKey}`;
      if (
        notified.has(key) ||
        (turnKey && notified.has(turnKey)) ||
        (convTextKey && notified.has(convTextKey))
      ) {
        return true;
      }
      rememberNotifiedKey(key);
      rememberNotifiedKey(turnKey);
      rememberNotifiedKey(convTextKey);
      let relayPublished = false;
      const publishCompletion = (needsAudio: boolean) => {
        if (relayPublished && !needsAudio) return;
        relayPublished = true;
        multiTabBus.publish({
          type: "notif:complete",
          dedupKey: key,
          turnKey,
          conversationId: normCid ?? null,
          title: e.title || "Gemini",
          text: (e.text ?? "").trim().slice(0, 200),
          needsAudio,
        });
      };
      if (ctx.settings.sound) {
        const startedHere = play(() => publishCompletion(true));
        publishCompletion(!startedHere);
      } else {
        publishCompletion(false);
      }
      notify(e);
      return true;
    };

    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      tryNotifyResponseEnd(e, true);
    });

    ctx.on("gemini:reply-turn-end", (e: ResponseEvent & { away?: boolean }) => {
      if (waitMode() !== "turn" || e.workflowComplete !== false) return;
      if (e.away) {
        tryNotifyElsewhere(e, false);
        return;
      }
      const text = e.text ?? readLatestActiveResponseText();
      tryNotifyResponseEnd({ ...e, text }, false);
    });

    ctx.on("gemini:workflow-complete", (e?: ResponseEvent) => {
      if (waitMode() !== "full") return;
      const cid = e?.conversationId ?? gemini.route().conversationId;
      const text = e?.text ?? readLatestActiveResponseText();
      tryNotifyResponseEnd(
        {
          conversationId: cid,
          title: e?.title || gemini.title?.() || "Gemini",
          hidden: Boolean(e?.hidden ?? document.hidden),
          responseId: e?.responseId ?? null,
          responseEl: e?.responseEl ?? null,
          text,
          startedAt: e?.startedAt,
          workflowStartedAt: e?.workflowStartedAt ?? e?.startedAt,
          workflowComplete: true,
        },
        true,
      );
    });

    // Also notify when a reply finishes in another chat (emitted by background/away tracking).
    ctx.on("gemini:response-elsewhere", (e: ResponseEvent) => {
      tryNotifyElsewhere(e, true);
    });

    ctx.provide("panel:responseNotification", (el: HTMLElement) => {
      el.append(
        h(
          "div",
          { class: "ggpp-field ggpp-field-inline" },
          h("div", { class: "ggpp-field-head" }, h("div", { class: "ggpp-field-desc" }, "Preview the notification sound.")),
          ui.button("Play preview", () => {
            gestured = true;
            play();
          }),
        ),
      );
    });
  },
});
