import { describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ACTION_TRANSITION_SHIELD_MS,
  BOOT_RESTING_OVERRIDE_MAX_AGE_MS,
  CHAT_STATUS_XTAB_STORAGE_KEY,
  createCrossTabChatStatusBus,
  isCrossTabRecordEligibleAgainstServer,
  LIVE_STATUS_LEASE_MS,
  readCrossTabConvStatusSnapshot,
  shouldAcceptCrossTabRecord,
} from "./crossTabStatusBus";

const HERE = dirname(fileURLToPath(import.meta.url));

describe("crossTabStatusBus & multi-tab ChatListStatus synchronization (v0.2.338)", () => {
  test("propagates Browser Sessions flag -> live -> done -> idle across 3 tabs with 12s action shield, readAt watermark, and hidden-tab demotion", () => {
    const storeData = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => storeData.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storeData.set(k, String(v));
      },
      removeItem: (k: string) => {
        storeData.delete(k);
      },
      clear: () => {
        storeData.clear();
      },
    } as unknown as Storage;

    const channels = new Map<string, Set<FakeBC>>();
    class FakeBC {
      name: string;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      constructor(name: string) {
        this.name = name;
        if (!channels.has(name)) channels.set(name, new Set());
        channels.get(name)!.add(this);
      }
      postMessage(data: unknown) {
        for (const peer of channels.get(this.name) ?? []) {
          if (peer !== this) peer.onmessage?.({ data } as MessageEvent);
        }
      }
      close() {
        channels.get(this.name)?.delete(this);
      }
    }

    const prevWin = (globalThis as any).window;
    const prevLs = (globalThis as any).localStorage;
    (globalThis as any).localStorage = fakeStorage;
    (globalThis as any).window = {
      localStorage: fakeStorage,
      BroadcastChannel: FakeBC,
      addEventListener() {},
      removeEventListener() {},
    };

    try {
      const T = Date.now();
      const updatesTab1: string[] = [];
      const updatesTab3: string[] = [];
      const bus1 = createCrossTabChatStatusBus({
        tabId: "tab-1-huixi",
        bootedAt: T + 1_000,
        onRemoteUpdate: (recs) => updatesTab1.push(...recs.map((r) => `${r.convId}:${r.state}`)),
      });
      const bus2 = createCrossTabChatStatusBus({
        tabId: "tab-2-browser-sessions",
        bootedAt: T + 1_000,
      });
      const bus3 = createCrossTabChatStatusBus({
        tabId: "tab-3-ggpp",
        bootedAt: T + 1_000,
        onRemoteUpdate: (recs) => updatesTab3.push(...recs.map((r) => `${r.convId}:${r.state}`)),
      });

      const CONV = "c_browsersess111111";

      // 1) Initial state: Browser Sessions needs user action (flag 🚩)
      bus2.publish({
        convId: CONV,
        state: "flag",
        authority: "foreground",
        nowMs: T + 2_000,
      });
      expect(bus1.get(CONV, T + 2_050)?.state).toBe("flag");
      expect(bus3.get(CONV, T + 2_050)?.state).toBe("flag");

      // 2) User completes Browser Sessions action in Tab 2 -> transitions flag -> live!
      const liveRec = bus2.publish({
        convId: CONV,
        state: "live",
        authority: "foreground",
        actionTransition: true,
        nowMs: T + 5_000,
      });
      expect(liveRec?.actionShieldUntil).toBe(T + 5_000 + ACTION_TRANSITION_SHIELD_MS);
      expect(bus1.get(CONV, T + 5_020)?.state).toBe("live");
      expect(bus3.get(CONV, T + 5_020)?.state).toBe("live");
      expect(readCrossTabConvStatusSnapshot(CONV, T + 5_020)?.state).toBe("live");

      // 3) Stale passive Relay poll in Tab 3 reporting "flag" 8s later (< 12s shield) MUST BE REJECTED!
      bus3.publish({
        convId: CONV,
        state: "flag",
        authority: "relay",
        nowMs: T + 13_000,
      });
      expect(bus1.get(CONV, T + 13_050)?.state).toBe("live");
      expect(bus3.get(CONV, T + 13_050)?.state).toBe("live");

      // 4) Subagent awaitingSynthesis flag propagates across tabs & keeps live snapshot active!
      bus2.heartbeatLive([{ convId: CONV, authority: "away-owner", awaitingSynthesis: true }], T + 18_000);
      expect(bus1.get(CONV, T + 18_100)?.awaitingSynthesis).toBe(true);
      expect(bus3.get(CONV, T + 18_100)?.awaitingSynthesis).toBe(true);

      // 5) Tab 2 is now hidden (`away-owner`) when a genuine 2nd user-action flag arrives on visible Tab 1's Relay poll at t=26s:
      //    Visible Relay transition after shield expiry MUST preempt hidden `away-owner` and restore `flag` across all tabs!
      bus1.publish({
        convId: CONV,
        state: "flag",
        authority: "relay",
        nowMs: T + 26_000,
      });
      expect(bus1.get(CONV, T + 26_050)?.state).toBe("flag");
      expect(bus2.get(CONV, T + 26_050)?.state).toBe("flag");
      expect(bus3.get(CONV, T + 26_050)?.state).toBe("flag");

      // 6) Completion while hidden (`done`, unread: true) -> User views & reads in Tab 2 (`idle`, markRead: true):
      //    Monotonic `readAt` prevents an older `done` packet from resurrecting the blue unread dot!
      bus2.publish({
        convId: CONV,
        state: "done",
        unread: true,
        authority: "away-owner",
        nowMs: T + 30_000,
      });
      expect(bus3.get(CONV, T + 30_050)?.state).toBe("done");
      expect(bus3.get(CONV, T + 30_050)?.unread).toBe(true);

      bus2.publish({
        convId: CONV,
        state: "idle",
        unread: false,
        authority: "foreground",
        markRead: true,
        nowMs: T + 32_000,
      });
      expect(bus3.get(CONV, T + 32_050)?.state).toBe("idle");
      expect(bus3.get(CONV, T + 32_050)?.readAt).toBe(T + 32_000);

      // Late/out-of-order `done` with updatedAt <= readAt is rejected by shouldAcceptCrossTabRecord
      const staleDone = {
        ...bus3.get(CONV, T + 32_050)!,
        sourceTabId: "tab-1-huixi",
        state: "done" as const,
        unread: true,
        authority: "relay" as const,
        seq: 99,
        updatedAt: T + 31_500,
        leaseUntil: T + 90_000,
      };
      expect(shouldAcceptCrossTabRecord(bus3.get(CONV, T + 32_050)!, staleDone, T + 32_100)).toBe(false);

      bus1.close();
      bus2.close();
      bus3.close();
    } finally {
      (globalThis as any).window = prevWin;
      (globalThis as any).localStorage = prevLs;
    }
  });

  test("boot-freshness rule prevents 5-minute-old pre-boot localStorage idle record from clobbering fresh server WAITING_FOR_USER flag on reload", () => {
    const storeData = new Map<string, string>();
    const t0 = 100_000;
    const staleIdleFrom5MinAgo = [
      {
        convId: "browsersess111111",
        state: "idle",
        unread: false,
        authority: "foreground",
        sourceTabId: "old-tab",
        seq: 1,
        updatedAt: t0,
        leaseUntil: t0 + 30 * 60_000,
      },
      {
        convId: "ggpp222222222222",
        state: "live",
        unread: false,
        authority: "foreground",
        awaitingSynthesis: true,
        sourceTabId: "peer-live-tab",
        seq: 2,
        updatedAt: t0 + 5 * 60_000 - 2_000,
        leaseUntil: t0 + 5 * 60_000 + LIVE_STATUS_LEASE_MS,
      },
    ];
    storeData.set(CHAT_STATUS_XTAB_STORAGE_KEY, JSON.stringify(staleIdleFrom5MinAgo));

    const prevWin = (globalThis as any).window;
    const prevLs = (globalThis as any).localStorage;
    const fakeStorage = {
      getItem: (k: string) => storeData.get(k) ?? null,
      setItem: (k: string, v: string) => storeData.set(k, String(v)),
      removeItem: (k: string) => storeData.delete(k),
    };
    (globalThis as any).localStorage = fakeStorage;
    (globalThis as any).window = {
      localStorage: fakeStorage,
      addEventListener() {},
      removeEventListener() {},
    };

    try {
      const reloadBootAt = t0 + 5 * 60_000; // 5 minutes later (> BOOT_RESTING_OVERRIDE_MAX_AGE_MS)
      const freshTabBus = createCrossTabChatStatusBus({
        tabId: "reloaded-tab-4",
        bootedAt: reloadBootAt,
        isLocalTabOwner: true,
      });
      const hydratedIdle = freshTabBus.get("browsersess111111", reloadBootAt);
      expect(hydratedIdle?.hydratedAtBoot).toBe(true);
      expect(reloadBootAt - hydratedIdle!.updatedAt).toBeGreaterThan(BOOT_RESTING_OVERRIDE_MAX_AGE_MS);
      // Fresh page load has `hasPrevServerSample: false` -> stale pre-boot `idle` MUST NOT override fresh server `WAITING_FOR_USER`!
      expect(
        isCrossTabRecordEligibleAgainstServer(hydratedIdle, {
          hasPrevServerSample: false,
          tabBootAt: freshTabBus.bootedAt,
          nowMs: reloadBootAt,
        }),
      ).toBe(false);

      // Meanwhile, an actively heartbeated `live` record from another open tab DOES hydrate on reload!
      const hydratedLive = freshTabBus.get("ggpp222222222222", reloadBootAt);
      expect(
        isCrossTabRecordEligibleAgainstServer(hydratedLive, {
          hasPrevServerSample: false,
          tabBootAt: freshTabBus.bootedAt,
          nowMs: reloadBootAt,
        }),
      ).toBe(true);
      // v0.2.344: excludeHydratedBoot filters pre-reload hydrated leases on the newly loaded active conversation,
      // and excludeOwnTab filters records published by the current tab's own bus instance!
      expect(
        readCrossTabConvStatusSnapshot("ggpp222222222222", reloadBootAt, {
          excludeOwnTab: true,
          excludeHydratedBoot: true,
        }),
      ).toBeNull();
      freshTabBus.publish({
        convId: "ownself1111111111",
        state: "live",
        authority: "foreground",
        awaitingSynthesis: true,
        nowMs: reloadBootAt + 100,
      });
      expect(
        readCrossTabConvStatusSnapshot("ownself1111111111", reloadBootAt + 150, {
          excludeOwnTab: true,
        }),
      ).toBeNull();
      expect(readCrossTabConvStatusSnapshot("ownself1111111111", reloadBootAt + 150)?.awaitingSynthesis).toBe(true);
      freshTabBus.close();
    } finally {
      (globalThis as any).window = prevWin;
      (globalThis as any).localStorage = prevLs;
    }
  });

  test("end-to-end ChatListStatus syncs Neon Island Relay ClientConversation store and suppresses stale outer [data-base-ui-tooltip-trigger] orange flag across tabs", () => {
    const target = resolve(HERE, "index.ts");
    const driver = String.raw`
import { mock } from "bun:test";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const target = process.env.CHAT_LIST_STATUS_INDEX;
const here = dirname(target);

mock.module(resolve(here, "../../shims/types"), () => ({
  definePlugin(definition) { return definition; },
}));
mock.module(resolve(here, "../../../../src/lib/icons"), () => ({
  I: new Proxy({}, { get: (_, k) => String(k) }),
}));

const ls = new Map();
const fakeStorage = {
  getItem: (k) => ls.get(k) ?? null,
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
const channels = new Map();
class FakeBC {
  constructor(name) {
    this.name = name;
    this.onmessage = null;
    if (!channels.has(name)) channels.set(name, new Set());
    channels.get(name).add(this);
  }
  postMessage(data) {
    for (const peer of channels.get(this.name) ?? []) {
      if (peer !== this && peer.onmessage) peer.onmessage({ data });
    }
  }
  close() {
    channels.get(this.name)?.delete(this);
  }
}

function makeEl(tag, attrs = {}) {
  const attrMap = { ...attrs };
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className: attrMap.class || "",
    textContent: "",
    dataset: {},
    style: {},
    children: [],
    parentElement: null,
    isConnected: true,
    classList: {
      contains: (c) => (el.className || "").split(/\s+/).includes(c),
    },
    setAttribute(k, v) { attrMap[k] = String(v); if (k === "class") el.className = String(v); },
    getAttribute(k) { return attrMap[k] ?? null; },
    hasAttribute(k) { return attrMap[k] !== undefined; },
    removeAttribute(k) { delete attrMap[k]; },
    append(...kids) {
      for (const k of kids) {
        if (k && typeof k === "object") { k.parentElement = el; el.children.push(k); }
      }
    },
    replaceChildren(...kids) {
      el.children = [];
      el.append(...kids);
    },
    remove() {
      if (el.parentElement) {
        el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
        el.parentElement = null;
      }
    },
    get firstChild() { return el.children[0] ?? null; },
    get childElementCount() { return el.children.length; },
    getBoundingClientRect: () => ({ width: 20, height: 20, left: 220, right: 240, top: 10, bottom: 30 }),
    matches(sel) {
      if (sel.includes(".ggpp-cls") && el.classList.contains("ggpp-cls")) return true;
      if (sel.includes("[style*='--x-width']") && (attrMap.style || "").includes("--x-width")) return true;
      return false;
    },
    closest(sel) {
      let cur = el;
      while (cur) {
        if (typeof cur.matches === "function" && cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(sel) { return el.querySelectorAll(sel)[0] ?? null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (sel === ".ggpp-cls" && c.classList?.contains("ggpp-cls")) out.push(c);
          else if (sel === ".ggpp-cls-icon" && c.classList?.contains("ggpp-cls-icon")) out.push(c);
          else if (sel.includes("a[href") && c.tagName === "A") out.push(c);
          else if (sel.includes("span[style*='font-variation-settings']") && c.tagName === "SPAN" && (c.getAttribute("style") || "").includes("font-variation-settings")) out.push(c);
          else if (sel === "[data-ggpp-cls-stale-flag]" && c.hasAttribute("data-ggpp-cls-stale-flag")) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
  };
  return el;
}

// Simulate Tab 3 ("GG++") holding a stale Neon Island Relay record & orange flag DOM for "Browser Sessions"
const relayRecords = new Map([
  [
    "client:assistant_lamda_ClientConversation:c_browsersess111111",
    {
      __id: "client:assistant_lamda_ClientConversation:c_browsersess111111",
      conversationState: "CLIENT_CONVERSATION_STATE_WAITING_FOR_USER",
      clientIsPending: false,
      unreadMetadata: { unreadTurnCount: "0" },
    },
  ],
]);
const relayEnv = {
  getStore: () => ({
    getSource: () => ({ get: (id) => relayRecords.get(id) }),
  }),
  commitUpdate(fn) {
    fn({
      get: (id) => {
        const rec = relayRecords.get(id);
        if (!rec) return null;
        return {
          getValue: (k) => rec[k],
          setValue: (v, k) => { rec[k] = v; },
          getLinkedRecord: (k) => k === "unreadMetadata" ? {
            getValue: (uk) => rec.unreadMetadata?.[uk],
            setValue: (uv, uk) => { rec.unreadMetadata[uk] = uv; },
          } : null,
          getOrCreateLinkedRecord: () => ({
            getValue: (uk) => rec.unreadMetadata?.[uk],
            setValue: (uv, uk) => { rec.unreadMetadata[uk] = uv; },
          }),
        };
      },
    });
  },
};

const bsRow = makeEl("div", { "data-testid": "conversation", "data-conversation-id": "c_browsersess111111" });
bsRow.getBoundingClientRect = () => ({ width: 260, height: 40, left: 0, right: 260, top: 0, bottom: 40 });
const bsLink = makeEl("a", { href: "/app/browsersess111111", "data-conversation-id": "c_browsersess111111" });
const rightSlot = makeEl("div", { style: "--x-width: 28px;" });
const tooltipTrigger = makeEl("span", { "data-base-ui-tooltip-trigger": "" });
const flagWrap = makeEl("div", { "aria-hidden": "true" });
const orangeFlagGlyph = makeEl("span", { "aria-hidden": "true", style: "font-variation-settings: 'FILL' 0;" });
orangeFlagGlyph.textContent = "flag";
orangeFlagGlyph._style = { display: "inline-flex", visibility: "visible", opacity: "1", color: "rgb(250, 123, 23)" };
flagWrap.append(orangeFlagGlyph);
tooltipTrigger.append(flagWrap);
rightSlot.append(tooltipTrigger);
bsRow.append(bsLink, rightSlot);
bsRow.__reactFiber$test = {
  memoizedProps: {
    conversation: { __id: "client:assistant_lamda_ClientConversation:c_browsersess111111" },
    environment: relayEnv,
  },
  return: null,
};

globalThis.localStorage = fakeStorage;
globalThis.window = {
  localStorage: fakeStorage,
  BroadcastChannel: FakeBC,
  addEventListener() {},
  removeEventListener() {},
};
globalThis.getComputedStyle = (el) => el._style || {
  display: "block",
  visibility: "visible",
  opacity: "1",
  animationName: "none",
  borderRadius: "0px",
};
globalThis.document = {
  hidden: false,
  hasFocus: () => true,
  createElement: (t) => makeEl(t),
  createTextNode: (t) => String(t),
  addEventListener() {},
  querySelectorAll: () => [],
};

let providedApi = null;
const ac = new AbortController();
const gemini = {
  SEL: {
    conversationRow: "[data-testid='conversation']",
    conversationLink: "a[href*='/app/']",
    conversationTitle: "[data-testid='conversation-title']",
    modelResponse: "model-response",
    userQuery: "user-query",
    responseActions: "message-actions",
    error: ".error",
    conversationTurn: ".turn",
  },
  route: () => ({ conversationId: "ggpp333333333333" }),
  isGenerating: () => false,
  qa: (sel) => (sel.includes("conversation") ? [bsRow] : []),
  watch: () => () => {},
};
const ctx = {
  signal: ac.signal,
  settings: { waitMode: "full" },
  css() {},
  cleanup() {},
  setInterval() { return 1; },
  use: (id) => (id === "gemini" ? gemini : {}),
  provide: (id, api) => { if (id === "chatListStatus") providedApi = api; },
  on() {},
  emit() {},
};

const mod = await import(pathToFileURL(target).href);
const busMod = await import(pathToFileURL(resolve(here, "crossTabStatusBus.ts")).href);
mod.default.start(ctx);

const beforeActionStatus = providedApi.getResolvedStatus("c_browsersess111111");

// Peer Tab 2 ("Browser Sessions") completes the action and broadcasts live!
const tab2Bus = busMod.createCrossTabChatStatusBus({ tabId: "tab-2-bs" });
tab2Bus.publish({
  convId: "c_browsersess111111",
  state: "live",
  authority: "foreground",
  actionTransition: true,
});

const afterActionStatus = providedApi.getResolvedStatus("c_browsersess111111");
const relayAfterLive = relayRecords.get("client:assistant_lamda_ClientConversation:c_browsersess111111").conversationState;
const rowNoFlagAttr = bsRow.getAttribute("data-ggpp-cls-xtab-no-flag");
const outerTriggerStaleFlag = tooltipTrigger.getAttribute("data-ggpp-cls-stale-flag");
const markStateLive = bsRow.querySelector(".ggpp-cls")?.dataset.s ?? null;

// Peer Tab 2 finishes while user is still on Tab 3 -> broadcasts done (unread: true)!
tab2Bus.publish({
  convId: "c_browsersess111111",
  state: "done",
  unread: true,
  authority: "away-owner",
});
const afterDoneStatus = providedApi.getResolvedStatus("c_browsersess111111");
const relayAfterDone = relayRecords.get("client:assistant_lamda_ClientConversation:c_browsersess111111");

tab2Bus.close();
ac.abort();
console.log(JSON.stringify({
  beforeActionStatus,
  afterActionStatus,
  relayAfterLive,
  rowNoFlagAttr,
  outerTriggerStaleFlag,
  markStateLive,
  afterDoneStatus,
  relayDoneState: relayAfterDone.conversationState,
  relayDoneUnread: relayAfterDone.unreadMetadata.unreadTurnCount,
}));
`;
    const proc = Bun.spawnSync({
      cmd: [process.execPath, "-e", driver],
      cwd: resolve(HERE, "../../../.."),
      env: { ...process.env, CHAT_LIST_STATUS_INDEX: target },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) {
      throw new Error(new TextDecoder().decode(proc.stderr) || `exit ${proc.exitCode}`);
    }
    const out = JSON.parse(new TextDecoder().decode(proc.stdout));
    expect(out.beforeActionStatus).toBe("flag");
    expect(out.afterActionStatus).toBe("live");
    expect(out.relayAfterLive).toBe("CLIENT_CONVERSATION_STATE_RUNNING");
    expect(out.rowNoFlagAttr).toBe("1");
    expect(out.outerTriggerStaleFlag).toBe("1");
    expect(out.markStateLive).toBe("live");
    expect(out.afterDoneStatus).toBe("done");
    expect(out.relayDoneState).toBe("CLIENT_CONVERSATION_STATE_COMPLETED");
    expect(out.relayDoneUnread).toBe("1");
  });
});
