import { definePlugin } from "../../shims/types";
import { debounce, eventElement, h, icon, uid } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { ModelsApi } from "../betterModeSelect";
import type { CustomInstructionsApi } from "../customInstructions";
import { isActionableSendButton, type GeminiApi, type ResponseEvent, type Route } from "../gemini";
import { readSidebarConversations } from "../gemini/sidebarSync";
import type { UiApi } from "../ui";
import { adopt, MAX_ITEMS, MAX_TEXT, move, prune, type Item, type Queues } from "./store";

/**
 * A message queue for Gemini, which has none: press Enter while a reply is being written and the
 * message waits in a tray above the message box. Each time a reply finishes, the next one is sent,
 * with the model that was selected when it was queued.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface QueueMountTarget {
  /** Element to insert the tray before (inside `input-container`), or null to prepend to `composer`. */
  beforeEl: HTMLElement | null;
  /** Element whose width matches the visible composer pill. */
  widthRef: HTMLElement;
}

/**
 * Mount the queue tray INSIDE `input-container` directly above `.input-area-container`
 * or `input-area-v2` so sticky/overlay composer layouts (e.g. Gemini Task follow-up pill)
 * never overlap the tray, and match the tray width to the actual visible input pill.
 */
export function resolveQueueMount(composer: HTMLElement): QueueMountTarget {
  const areaContainer = composer.querySelector<HTMLElement>(".input-area-container");
  const inputAreaV2 = composer.querySelector<HTMLElement>("input-area-v2");
  const beforeEl = areaContainer ?? inputAreaV2 ?? null;
  const widthRef =
    composer.querySelector<HTMLElement>("input-area-v2 .input-area") ??
    inputAreaV2 ??
    areaContainer ??
    composer;
  return { beforeEl, widthRef };
}

/**
 * Detect whether Gemini accepted a submitted queued prompt across normal turns,
 * mid-generation Task/Steer sends (`wasReplying === true`), and virtualized
 * 10-turn `infinite-scroller` windows where total `user-query` count stays capped.
 */
export function hasQueueSendBeenAccepted(opts: {
  prevUserCount: number;
  prevLastUser: unknown;
  curUsers: readonly unknown[];
  editorCleared: boolean;
  wasReplying: boolean;
  isReplying: boolean;
}): boolean {
  const { prevUserCount, prevLastUser, curUsers, editorCleared, wasReplying, isReplying } = opts;
  if (curUsers.length > prevUserCount) return true;
  if (curUsers.length > 0 && curUsers[curUsers.length - 1] !== prevLastUser) return true;
  if (editorCleared) return true;
  if (!wasReplying && isReplying) return true;
  return false;
}

export default definePlugin({
  id: "betterQueue",
  name: "BetterQueue",
  description: "Press Enter while Gemini is replying to queue your next message. Queued messages are sent in order as each reply finishes.",
  tags: ["Composer"],
  icon: I.list,
  enabledByDefault: true,
  updated: "2026-12-13",
  dependencies: ["gemini", "ui"],
  liveSettings: true,
  settings: {
    showQueueMode: {
      type: "boolean",
      label: "Model per message",
      description: "Remember the model selected when a message is queued, show it on the message, and send with it. Needs BetterModeSelect.",
      default: true,
    },
    persistAcrossRefresh: {
      type: "boolean",
      label: "Keep after refresh",
      description: "Restore unsent queued messages in this browser after a reload (for 24 hours).",
      default: true,
    },
  },
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const ui = ctx.use<UiApi>("ui");
    const models = () => (ctx.settings.showQueueMode ? ctx.tryUse<ModelsApi>("models") : undefined);

    let queues: Queues = ctx.settings.persistAcrossRefresh ? prune(await ctx.data.get<Queues>("queues", {}), Date.now()) : {};
    /** Chats whose queue stopped because a reply was stopped or failed. */
    const paused = new Set<string>();
    const knownSidebarIds = new Set<string>();
    const refreshSidebarIds = () => {
      for (const id of readSidebarConversations(document, gemini.SEL).byId.keys()) knownSidebarIds.add(id);
    };
    refreshSidebarIds();
    let adoptedNewKey: string | null = null;
    let pendingImmediate: { k: string; id: string } | null = null;
    let sending = false;
    let collapsed = false;
    type TrayMount = {
      tray: HTMLElement;
      slot: HTMLElement;
      syncPos: () => void;
    };
    const trays = new Set<TrayMount>();

    const keyOf = (r: Route) => r.conversationId ?? (r.isHome ? "new" : null);
    const key = () => keyOf(gemini.route());
    const list = (k = key()) => (k ? (queues[k] ?? []) : []);
    const setList = (k: string, items: Item[]) => {
      if (items.length) queues = { ...queues, [k]: items };
      else {
        const { [k]: _, ...rest } = queues;
        queues = rest;
        paused.delete(k);
      }
      save();
      render();
    };
    const save = debounce(() => void ctx.data.set("queues", ctx.settings.persistAcrossRefresh ? prune(queues, Date.now()) : {}), 300);
    ctx.cleanup(() => save.cancel());
    // Queued in another tab, or sent from it.
    ctx.on("data:changed", ({ key: k, value }: { key: string; value: Queues }) => {
      if (k !== "betterQueue:queues" || sending || !value || typeof value !== "object") return;
      queues = { ...value, ...(queues.new ? { new: queues.new } : {}) };
      render();
    });

    const replying = () => gemini.isGenerating();
    const resolveKey = (k: string) => (k === "new" && adoptedNewKey ? adoptedNewKey : k);
    const composerHasAttachments = (): boolean => {
      const comp = gemini.composer();
      if (!comp) return false;
      if (comp.querySelector("uploader-file-preview, user-query-file-preview, .uploaded-file-preview")) return true;
      for (const c of comp.querySelectorAll(".file-preview-container, [data-test-id*='attachment' i], [data-test-id*='file-preview' i]")) {
        if (c.children.length > 0) return true;
      }
      return false;
    };

    // ---------- queueing ----------

    window.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Enter" || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.keyCode === 229) return;
        if (!gemini.editor()?.contains(e.target as Node) || !replying()) return;
        if (sending) {
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        if (composerHasAttachments()) {
          e.preventDefault();
          e.stopImmediatePropagation();
          ui.toast({ title: "Attachments can't be queued", body: "Wait for this reply to finish or stop it before sending files.", icon: I.list });
          return;
        }
        const k = key();
        const text = gemini.editorText().trim();
        if (!k || !text) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (list(k).length >= MAX_ITEMS) {
          ui.toast({ title: "Queue is full", body: `At most ${MAX_ITEMS} messages can wait in one chat.`, icon: I.list });
          return;
        }
        setList(k, [...list(k), { id: uid("q"), text: text.slice(0, MAX_TEXT), model: models()?.current() ?? "", at: Date.now() }]);
        gemini.setEditorText("");
      },
      { capture: true, signal: ctx.signal },
    );

    // ---------- sending ----------

    async function until(test: () => boolean, ms: number) {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) if (test()) return true;
      return test();
    }

    let internalStopUntil = 0;

    const visibleStopButton = (): HTMLElement | null => {
      for (const el of gemini.qa(gemini.SEL.stop)) {
        if (el.closest(gemini.SEL.immersiveHost ?? gemini.SEL.immersiveChip)) continue;
        const btn = el.matches("button") ? el : el.querySelector<HTMLElement>("button") ?? el;
        const r = btn.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return btn;
      }
      return null;
    };

    const canClickSend = () => isActionableSendButton(gemini.sendButton());
    const contentUsers = () => gemini.qa(gemini.SEL.userQuery).filter((u) => gemini.hasUserPromptContent(u));

    async function sendItem(k: string, it: Item, opts: { immediate?: boolean } = {}) {
      const immediate = !!opts.immediate;
      if (sending) {
        if (immediate && key() === resolveKey(k)) pendingImmediate = { k: resolveKey(k), id: it.id };
        return;
      }
      if (key() !== resolveKey(k)) return;
      if (k === "new") adoptedNewKey = null;
      sending = true;
      stoppedAt = 0;
      paused.delete(resolveKey(k));
      render();
      const draft = gemini.editorText().trim();
      const m = models();
      const before = m?.current() ?? "";
      let switchedModel = false;
      try {
        if (!replying() && m && it.model && it.model !== before) {
          switchedModel = await m.pickByName(it.model);
          if (switchedModel) await sleep(250);
        }
        if (key() !== resolveKey(k)) return;
        const curItem = list(resolveKey(k)).find((x) => x.id === it.id) ?? it;
        const sendText = ctx.tryUse<CustomInstructionsApi>("customInstructions")?.apply(curItem.text, resolveKey(k)) ?? curItem.text;

        gemini.setEditorText(sendText);

        if (immediate && replying()) {
          // 1) In Task/Agent mode, Gemini exposes an active Steer/Send button once text enters the editor.
          const canSteerLive = await until(canClickSend, 550);
          if (key() !== resolveKey(k)) return;
          if (!canSteerLive) {
            // 2) In standard Chat mode, stop the active reply without pausing the queue, then send immediately.
            const stopBtn = visibleStopButton();
            if (stopBtn) {
              internalStopUntil = Date.now() + 8000;
              stopBtn.click();
              await until(() => !visibleStopButton() && !replying(), 5000);
              await sleep(120);
              if (key() !== resolveKey(k)) return;
            } else if (!canClickSend()) {
              // Active tool/subagent step where Gemini temporarily hides Stop: promote to #1 without pausing queue.
              const ak = resolveKey(k);
              gemini.setEditorText(draft);
              setList(ak, move(list(ak), curItem.id, 0));
              ui.toast({ title: "Moved to top of queue", body: "Sends automatically as soon as this tool step finishes.", icon: I.list });
              return;
            }
            if (!switchedModel && m && curItem.model && curItem.model !== (m.current() ?? "")) {
              switchedModel = await m.pickByName(curItem.model);
              if (switchedModel) await sleep(250);
            }
            if (key() !== resolveKey(k)) return;
            gemini.setEditorText(sendText);
          }
        }

        const ready = () => (immediate ? canClickSend() : canClickSend() && !replying());
        let clicked = false;
        let hadEditorText = false;
        let prevCount = 0;
        let prevLastUser: HTMLElement | null = null;
        let wasReplying = replying();

        if (await until(ready, 3500)) {
          if (key() !== resolveKey(k)) return;
          if (!list(resolveKey(k)).some((x) => x.id === curItem.id)) {
            gemini.setEditorText(draft);
            return;
          }
          if (gemini.editorText().trim() !== sendText.trim()) {
            gemini.setEditorText(sendText);
            if (!(await until(ready, 1200))) {
              gemini.setEditorText(draft);
              paused.add(resolveKey(k));
              ui.toast({ title: "Queued message not sent", body: "Send button did not stay ready. Press Resume to try again.", icon: I.list });
              return;
            }
          }
          if (key() !== resolveKey(k) || gemini.editorText().trim() !== sendText.trim()) {
            return;
          }
          const prevUsers = contentUsers();
          prevCount = prevUsers.length;
          prevLastUser = prevUsers[prevUsers.length - 1] ?? null;
          wasReplying = replying();
          hadEditorText = !!gemini.editorText().trim();
          clicked = gemini.send();
        }

        const started =
          clicked &&
          (await until(() => {
            const curUsers = contentUsers();
            return hasQueueSendBeenAccepted({
              prevUserCount: prevCount,
              prevLastUser,
              curUsers,
              editorCleared: hadEditorText && !gemini.editorText().trim(),
              wasReplying,
              isReplying: replying(),
            });
          }, 6000));

        const ak = resolveKey(k);
        if (!started) {
          if (key() === ak) gemini.setEditorText(draft);
          paused.add(ak);
          ui.toast({ title: "Queued message not sent", body: "Gemini didn't accept it. The queue is paused; press Resume to try again.", icon: I.list });
          return;
        }
        setList(
          ak,
          list(ak).filter((x) => x.id !== curItem.id),
        );
        // Gemini empties the box when it sends; put back what you were typing.
        if (draft && draft !== sendText.trim() && draft !== curItem.text.trim()) {
          setTimeout(() => key() === resolveKey(k) && !gemini.editorText().trim() && gemini.setEditorText(draft), 400);
        }
        if (switchedModel && m && curItem.model && before && before !== curItem.model && key() === ak) await m.pickByName(before);
      } catch (e) {
        ctx.log.error("sending a queued message failed", e);
        paused.add(resolveKey(k));
      } finally {
        if (internalStopUntil > Date.now()) {
          internalStopUntil = Math.min(internalStopUntil, Date.now() + 2000);
        }
        sending = false;
        render();
        if (pendingImmediate) {
          const nextReq = pendingImmediate;
          pendingImmediate = null;
          const ak = resolveKey(nextReq.k);
          const target = list(ak).find((x) => x.id === nextReq.id);
          if (target && key() === ak) {
            setTimeout(() => void sendItem(ak, target, { immediate: true }), 80);
          }
        }
      }
    }

    function next(k: string) {
      const first = list(k)[0];
      if (first && !paused.has(k) && !replying()) void sendItem(k, first);
    }

    // Stopping a reply pauses the queue, so you can step in before the next message goes out.
    let stoppedAt = 0;
    document.addEventListener(
      "click",
      (e) => {
        if (Date.now() < internalStopUntil) return;
        const t = eventElement(e.target);
        if (!t?.closest?.(gemini.SEL.stop) || t.closest?.(gemini.SEL.immersiveHost ?? gemini.SEL.immersiveChip)) return;
        stoppedAt = Date.now();
      },
      { capture: true, signal: ctx.signal },
    );

    ctx.on("gemini:response-end", (e: ResponseEvent) => {
      const k = e.conversationId ?? key();
      if (!k || !list(k).length) return;
      if (sending || Date.now() < internalStopUntil) return;
      if (e.interrupted || e.error || Date.now() - stoppedAt < 5000) {
        stoppedAt = 0;
        paused.add(k);
        render();
        return;
      }
      // Let Gemini finish rendering the reply before the next send.
      setTimeout(() => next(k), 800);
    });

    ctx.on("gemini:route", ({ route, prev }: { route: Route; prev: Route }) => {
      if (
        prev.conversationId === null &&
        route.conversationId &&
        queues.new?.length &&
        !knownSidebarIds.has(route.conversationId)
      ) {
        queues = adopt(queues, route.conversationId);
        adoptedNewKey = route.conversationId;
        if (paused.delete("new")) paused.add(route.conversationId);
        save();
      }
      refreshSidebarIds();
      if (route.conversationId) knownSidebarIds.add(route.conversationId);
      render();
    });

    // ---------- tray ----------

    ctx.css(`
      .ggpp-q-slot { flex: 0 0 auto; align-self: center; box-sizing: border-box; width: 100%; margin: 0 auto 8px; pointer-events: none; }
      .ggpp-q-slot[hidden] { display: none !important; }
      body.ggpp-immersive-open .ggpp-q-slot, body.ggpp-immersive-open .ggpp-q { display: none !important; }
      .ggpp-q { position: fixed; z-index: 10; pointer-events: auto !important; box-sizing: border-box; margin: 0; border-radius: 20px; background: var(--ggpp-surface); color: var(--ggpp-fg); font: 400 14px/20px var(--ggpp-font); box-shadow: 0 0 0 1px var(--ggpp-border-soft); }
      .ggpp-q[hidden] { display: none !important; }
      .ggpp-q button { pointer-events: auto !important; user-select: none; -webkit-user-drag: none; }
      .ggpp-q button * { pointer-events: none; }
      .ggpp-q-head { display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 16px; }
      .ggpp-q-title { font-weight: 500; }
      .ggpp-q-state { color: var(--ggpp-fg-2); font-size: 13px; }
      .ggpp-q-head .ggpp-spacer { flex: 1; }
      .ggpp-q-list { display: grid; gap: 2px; padding: 0 8px 8px; max-height: 40vh; overflow: auto; }
      .ggpp-q-row { display: flex; align-items: center; gap: 4px; padding: 4px 4px 4px 12px; border-radius: 14px; background: var(--ggpp-bg); cursor: grab; }
      .ggpp-q-row.ggpp-drag { opacity: .4; }
      .ggpp-q-row.ggpp-over { box-shadow: inset 0 2px 0 var(--ggpp-accent); }
      .ggpp-q-text { flex: 1; min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-wrap; word-break: break-word; }
      .ggpp-q-num { color: var(--ggpp-fg-3); font-size: 12px; min-width: 1.5em; }
      .ggpp-q-chip { all: unset; box-sizing: border-box; height: 24px; padding: 0 8px; border-radius: 12px; font-size: 12px; color: var(--ggpp-fg-2); box-shadow: inset 0 0 0 1px var(--ggpp-border); cursor: pointer; white-space: nowrap; max-width: 9rem; overflow: hidden; text-overflow: ellipsis; }
      .ggpp-q-chip:hover { background: var(--ggpp-hover); }
      .ggpp-q .ggpp-icon-btn { width: 32px; height: 32px; }
    `);

    function row(k: string, it: Item, i: number, items: Item[]) {
      const m = models();
      const el = h(
        "div",
        { class: "ggpp-q-row", dataset: { id: it.id } },
        h("span", { class: "ggpp-q-num" }, String(i + 1)),
        h("span", { class: "ggpp-q-text", title: it.text }, it.text),
        m &&
          it.model &&
          h(
            "button",
            {
              class: "ggpp-q-chip",
              type: "button",
              "data-ggpp-tooltip": `Sent with ${it.model}. Click to change.`,
              "data-ggpp-tooltip-pos": "above",
              "aria-label": `Sent with ${it.model}. Click to change.`,
              onclick: (e: MouseEvent) => {
                e.preventDefault();
                e.stopPropagation();
                const choices = m.list();
                if (!choices.length) return;
                ui.menu(
                  e.currentTarget as HTMLElement,
                  choices.map((c) => ({
                    label: c.name,
                    checked: c.name === it.model,
                    onClick: () => setList(k, list(k).map((x) => (x.id === it.id ? { ...x, model: c.name } : x))),
                  })),
                );
              },
            },
            h("span", null, it.model),
          ),
        ui.iconButton(I.edit, "Edit queued message", async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const text = await ui.prompt({ title: "Edit queued message", value: it.text, multiline: true });
          if (text === null) return;
          const t = text.trim().slice(0, MAX_TEXT);
          setList(k, t ? list(k).map((x) => (x.id === it.id ? { ...x, text: t } : x)) : list(k).filter((x) => x.id !== it.id));
        }),
        replying() &&
          items.length > 1 &&
          i > 0 &&
          ui.iconButton(["M12 19V8", "M7 13l5-5 5 5", "M5 5h14"], "Move to top (send next)", (e) => {
            e.preventDefault();
            e.stopPropagation();
            paused.delete(k);
            setList(k, move(list(k), it.id, 0));
          }),
        ui.iconButton(["M5 12h14", "M12 5l7 7-7 7"], "Send now", (e) => {
          e.preventDefault();
          e.stopPropagation();
          stoppedAt = 0;
          paused.delete(k);
          void sendItem(k, it, { immediate: true });
        }),
        ui.iconButton(I.x, "Remove from queue", (e) => {
          e.preventDefault();
          e.stopPropagation();
          setList(k, list(k).filter((x) => x.id !== it.id));
        }),
      );
      // Keep row non-draggable by default so Gecko/Chromium HTML5 drag controllers can never swallow button clicks.
      el.draggable = false;
      for (const btn of el.querySelectorAll<HTMLButtonElement>("button")) {
        btn.draggable = false;
      }
      let cleanupDragListeners: (() => void) | null = null;
      const disarm = () => {
        el.draggable = false;
        cleanupDragListeners?.();
        cleanupDragListeners = null;
      };
      el.addEventListener(
        "pointerdown",
        (e: PointerEvent) => {
          disarm();
          if (e.button !== 0 || eventElement(e.target)?.closest?.("button")) {
            return;
          }
          el.draggable = true;
          const onUp = () => disarm();
          window.addEventListener("pointerup", onUp, true);
          window.addEventListener("mouseup", onUp, true);
          cleanupDragListeners = () => {
            window.removeEventListener("pointerup", onUp, true);
            window.removeEventListener("mouseup", onUp, true);
          };
        },
        { capture: true },
      );
      el.addEventListener("dragstart", (e) => {
        if (!el.draggable || eventElement(e.target)?.closest?.("button")) {
          e.preventDefault();
          return;
        }
        e.dataTransfer?.setData("text/x-ggpp-queue", it.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        el.classList.add("ggpp-drag");
      });
      el.addEventListener("dragend", () => {
        disarm();
        el.classList.remove("ggpp-drag");
      });
      el.addEventListener("dragover", (e) => {
        if (!e.dataTransfer?.types.includes("text/x-ggpp-queue")) return;
        e.preventDefault();
        el.classList.add("ggpp-over");
      });
      el.addEventListener("dragleave", () => el.classList.remove("ggpp-over"));
      el.addEventListener("drop", (e) => {
        e.preventDefault();
        el.classList.remove("ggpp-over");
        const id = e.dataTransfer?.getData("text/x-ggpp-queue");
        if (id && id !== it.id) setList(k, move(list(k), id, items.findIndex((x) => x.id === it.id)));
      });
      return el;
    }

    function render() {
      const k = key();
      const items = list(k);
      const busy = replying();
      const stalled = !!k && items.length > 0 && !busy && !sending;
      for (const { tray, slot, syncPos } of trays) {
        const empty = !items.length || !k;
        tray.hidden = empty;
        slot.hidden = empty;
        if (empty) {
          tray.replaceChildren();
          continue;
        }
        const state = sending ? "Sending…" : paused.has(k) ? "Paused" : busy ? "Sends when this reply finishes" : "Waiting";
        tray.replaceChildren(
          h(
            "div",
            { class: "ggpp-q-head" },
            icon(I.list, 16),
            h("span", { class: "ggpp-q-title" }, `${items.length} queued`),
            h("span", { class: "ggpp-q-state" }, state),
            h("span", { class: "ggpp-spacer" }),
            (stalled || (paused.has(k) && !sending) || (collapsed && busy && !sending)) &&
              ui.button(
                stalled ? "Send next" : paused.has(k) ? "Resume" : "Send now",
                (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const wasCollapsedBusy = !stalled && !paused.has(k) && collapsed && busy;
                  stoppedAt = 0;
                  paused.delete(k);
                  render();
                  const first = list(k)[0];
                  if (first && (!replying() || wasCollapsedBusy)) void sendItem(k, first, { immediate: true });
                  else next(k);
                },
                "primary",
              ),
            ui.iconButton(I.trash, "Clear queue", async (e) => {
              e.preventDefault();
              e.stopPropagation();
              if (await ui.confirm({ title: "Clear queue", body: `Remove ${items.length} queued message(s)?`, confirm: "Clear", danger: true })) setList(k, []);
            }),
            ui.iconButton(collapsed ? ["M18 15l-6-6-6 6"] : I.chevronDown, "Toggle queued messages", (e) => {
              e.preventDefault();
              e.stopPropagation();
              collapsed = !collapsed;
              render();
            }),
          ),
          ...(collapsed ? [] : [h("div", { class: "ggpp-q-list" }, items.map((it, i) => row(k, it, i, items)))]),
        );
        syncPos();
        requestAnimationFrame(syncPos);
      }
    }

    ctx.cleanup(
      gemini.watch(gemini.SEL.composer, (composer) => {
        // Reserve exact in-flow height inside `input-container` while mounting the interactive tray in `#ggpp-layer`
        // so Gemini's composer stacking contexts, ::before/::after overlays, and pointer-events rules can never occlude it.
        const slot = h("div", { class: "ggpp-q-slot", hidden: true, "aria-hidden": "true" });
        const { beforeEl, widthRef } = resolveQueueMount(composer);
        if (beforeEl) beforeEl.before(slot);
        else composer.prepend(slot);

        const tray = h("div", { class: "ggpp-q", hidden: true, role: "region", "aria-label": "Queued messages" });
        tray.addEventListener("pointerdown", (e) => {
          if (eventElement(e.target)?.closest?.("button")) e.stopPropagation();
        });
        tray.addEventListener("mousedown", (e) => {
          if (eventElement(e.target)?.closest?.("button")) e.stopPropagation();
        });
        const layer = ui.ensureLayer?.() ?? document.getElementById("ggpp-layer") ?? document.body;
        // Prepend so modals, menus, toasts, and tooltips appended to #ggpp-layer always sit above the queue tray.
        layer.prepend(tray);

        let lastH = -1;
        let lastTop = -1;
        let lastLeft = -1;
        let lastWidth = -1;
        const syncPos = () => {
          const liveLayer = document.getElementById("ggpp-layer");
          if (liveLayer && tray.parentElement !== liveLayer) {
            liveLayer.prepend(tray);
          }
          if (tray.hidden || !slot.isConnected || !composer.isConnected) {
            if (!slot.hidden) slot.hidden = true;
            lastH = -1;
            return;
          }
          if (slot.hidden) slot.hidden = false;
          const refRect = widthRef.getBoundingClientRect();
          const compRect = composer.getBoundingClientRect();
          const w = Math.round(refRect.width || compRect.width || composer.offsetWidth || 760);
          const left = Math.round(refRect.width > 0 ? refRect.left : compRect.left);
          if (w <= 0 || compRect.height <= 0) {
            tray.style.visibility = "hidden";
            return;
          }
          tray.style.visibility = "";
          if (w !== lastWidth) {
            lastWidth = w;
            tray.style.width = `${w}px`;
          }
          if (left !== lastLeft) {
            lastLeft = left;
            tray.style.left = `${left}px`;
          }
          const hPx = Math.round(tray.getBoundingClientRect().height || tray.offsetHeight);
          if (hPx > 0 && hPx !== lastH) {
            lastH = hPx;
            slot.style.height = `${hPx}px`;
          }
          const slotRect = slot.getBoundingClientRect();
          const top = Math.round(slotRect.top);
          if (top !== lastTop) {
            lastTop = top;
            tray.style.top = `${top}px`;
          }
        };

        const mount: TrayMount = { tray, slot, syncPos };
        trays.add(mount);
        render();
        const ro = new ResizeObserver(syncPos);
        ro.observe(composer);
        ro.observe(slot);
        ro.observe(tray);
        if (widthRef !== composer) ro.observe(widthRef);
        const onViewport = () => {
          if (!tray.hidden) syncPos();
        };
        window.addEventListener("resize", onViewport);
        window.addEventListener("scroll", onViewport, true);
        const syncTimer = window.setInterval(onViewport, 250);
        return () => {
          clearInterval(syncTimer);
          window.removeEventListener("resize", onViewport);
          window.removeEventListener("scroll", onViewport, true);
          ro.disconnect();
          tray.remove();
          slot.remove();
          trays.delete(mount);
        };
      }),
    );
    // The state line and send buttons follow the reply starting and stopping.
    ctx.on("gemini:generating", () => render());
    ctx.on("settings:betterQueue", () => {
      save();
      render();
    });
  },
});
