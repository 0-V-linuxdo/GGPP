import { definePlugin } from "../../shims/types";
import { h, icon, svg } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { ChatBarApi } from "../chatBar";
import type { GeminiApi } from "../gemini";
import type { UiApi } from "../ui";
import { calendar, dayKey, record, signed, used, type Day, type Log } from "./stats";
import {
  accountKeyFromPath,
  bumpUsageGeneration,
  getUsageDiagnostics,
  noteUsageDiagAttempt,
  noteUsageDiagResult,
  noteUsageDiagSkip,
  onUsageEvent,
  replayUsage,
  type ParsedUsageMetrics,
} from "../../usageObserver";
import { usageDiagDisplayRows, type UsageDiagnostics } from "../../usageDiag";
import { collectComposerAppearanceDiagnostics } from "../../composerAppearanceDiagnostics";
import {
  COMPOSER_BUTTON_ROLES,
  composerButtonViewRows,
  sanitizeComposerAppearanceForView,
} from "./composerAppearanceView";
import {
  buildHoverTooltip,
  detectUsageUiLang,
  formatResetLocal,
  formatUsagePct,
  formatWindowHoverLine,
  formatWeeklyHoverLine,
  resolveResetDisplayPhrase,
  resetTime,
  staleHint,
  todayBaselineExplain,
  modalTitle,
  modalNoLive,
  dayLabelToday,
  statsToggleTitle,
  statsToggleHint,
  statsOffHint,
  statsEmptyHint,
  nothingThatDay,
  detailTermBefore,
  detailTermAfter,
  detailTermUsed,
  detailTermCurrent,
  detailTermLast,
  detailTermStart,
  weeklyResetCaption,
  hoverFooter,
  hoverTitle,
  hoverWaiting,
  formatSignedDelta,
  type UsageUiLang,
} from "./usageCopy";
import { createUsageTooltipController } from "./usageTooltipController";

/** Re-export for any callers/tests that imported resetTime from this module. */
export { resetTime };


/**
 * Gemini's usage limits (5-hour window and weekly) as a ring in the message box.
 * Numbers come from real Gemini sources only:
 *   1) DOM text while on /usage (legacy path),
 *   2) Voyager-style batchexecute capture on /usage + MAIN-world replay with WIZ tokens
 *      (see sites/gemini/usageObserver.ts; default recipe jSf9Qc / []).
 * Never invent or estimate usage.
 */

interface Usage {
  window?: number;
  windowReset?: string;
  /** When the 5-hour window resets (ms), if the text could be read. */
  windowResetAt?: number;
  weekly?: number;
  weeklyReset?: string;
  weeklyResetAt?: number;
  /** Voyager accountKey (`u/N` or default) — prevents cross-slot cache bleed. */
  accountKey?: string;
  at: number;
}

const REFRESH_MS = 60_000;

/** Pull "NN%" values and their reset hints out of the usage page text. */
function parse(text: string): Usage {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const pick = (label: RegExp) => {
    const i = lines.findIndex((l) => label.test(l));
    if (i < 0) return {};
    const near = lines.slice(i, i + 6);
    const pct = near.map((l) => l.match(/(\d+(?:\.\d+)?)\s*%/)).find(Boolean);
    const reset = near.find((l) => /reset|重置/i.test(l));
    return { pct: pct ? Number(pct[1]) : undefined, reset };
  };
  const cur = pick(/current usage|5[- ]?hour|当前用量|目前用量/i);
  const week = pick(/weekly|每周|每週/i);
  const now = Date.now();
  return {
    window: cur.pct,
    windowReset: cur.reset,
    windowResetAt: resetTime(cur.reset, now),
    weekly: week.pct,
    weeklyReset: week.reset,
    weeklyResetAt: resetTime(week.reset, now),
    at: now,
  };
}


/** Locale-aware reset label; browser local TZ via Date — not hard-coded Asia/Shanghai. */
function formatResetEpoch(epoch: number | undefined, now: number, lang: UsageUiLang = detectUsageUiLang()): string | undefined {
  return formatResetLocal(epoch, now, lang);
}

/** Map Voyager-parsed batchexecute metrics into GG++ Usage (real values only). */
function fromMetrics(m: ParsedUsageMetrics): Usage | null {
  if (!m.daily && !m.weekly) return null;
  const now = Date.now();
  const windowReset = formatResetEpoch(m.daily?.resetEpoch, now);
  const weeklyReset = formatResetEpoch(m.weekly?.resetEpoch, now);
  return {
    window: m.daily?.percent,
    windowReset,
    windowResetAt: m.daily ? m.daily.resetEpoch * 1000 : undefined,
    weekly: m.weekly?.percent,
    weeklyReset,
    weeklyResetAt: m.weekly ? m.weekly.resetEpoch * 1000 : undefined,
    accountKey: accountKeyFromPath(),
    at: now,
  };
}


/**
 * Sample composer appearance via the peer helper (other thread owns the file).
 * Called only when the usage settings panel draws — never triggers usage RPC.
 */

function fillComposerAppearanceSlot(slot: HTMLElement) {
  let raw: unknown;
  try {
    raw = collectComposerAppearanceDiagnostics();
  } catch {
    slot.replaceChildren(h("p", { class: "ggpp-muted" }, "Composer appearance diagnostics: sample failed."));
    return;
  }
  const data = sanitizeComposerAppearanceForView(raw);
  const isZh = detectUsageUiLang() === "zh";
  const kids: Node[] = [
    h("div", { class: "ggpp-ud-strong" }, isZh ? "输入框外观采样" : "Composer appearance"),
    h(
      "p",
      { class: "ggpp-muted" },
      isZh
        ? "仅在打开面板时采样，不含聊天内容与链接。"
        : "Sampled locally when this panel opens; contains no chat content or links.",
    ),
    h(
      "div",
      { class: "ggpp-ud-diag-dl", role: "group", "aria-label": "composer summary" },
      h("dt", null, "errorCode"),
      h("dd", null, data.errorCode),
      h("dt", null, "hasInputGradient"),
      h("dd", null, data.hasInputGradient ? "true" : "false"),
    ),
  ];
  for (const id of Object.keys(data.layers) as (keyof typeof data.layers)[]) {
    const layer = data.layers[id];
    const fields: { k: string; v: string }[] = [{ k: "present", v: layer.present ? "true" : "false" }];
    for (const [k, v] of Object.entries(layer)) {
      if (k === "present" || typeof v !== "string") continue;
      fields.push({ k, v });
    }
    kids.push(
      h(
        "div",
        { class: "ggpp-ud-composer-layer", "data-layer": id },
        h("div", { class: "ggpp-ud-strong" }, id),
        h(
          "dl",
          { class: "ggpp-ud-diag-dl" },
          ...fields.flatMap((f) => [h("dt", null, f.k), h("dd", null, f.v)]),
        ),
      ),
    );
  }
  kids.push(h("div", { class: "ggpp-ud-strong" }, "Composer buttons"));
  for (const role of COMPOSER_BUTTON_ROLES) {
    const rows = composerButtonViewRows(data.buttons[role]);
    kids.push(
      h(
        "div",
        { class: "ggpp-ud-composer-layer", "data-button": role },
        h("div", { class: "ggpp-ud-strong" }, role),
        h(
          "dl",
          { class: "ggpp-ud-diag-dl", "aria-label": `composer button ${role}` },
          ...rows.flatMap((f) => [h("dt", null, f.key), h("dd", null, f.value)]),
        ),
      ),
    );
  }
  slot.replaceChildren(...kids);
}


export default definePlugin({
  id: "usageDisplay",
  name: "UsageDisplay",
  description: "Show your Gemini usage limits (5-hour and weekly) as a ring in the message box.",
  tags: ["Composer"],
  icon: I.clock,
  enabledByDefault: true,
  updated: "2026-10-21",
  dependencies: ["gemini", "chatBar", "ui"],
  liveSettings: true,
  settings: {
    showPercent: { type: "boolean", label: "Show percent", description: "Show the used percent next to the ring.", default: false },
    source: {
      type: "select",
      label: "Ring shows",
      default: "max",
      options: [
        { value: "max", label: "Whichever is higher" },
        { value: "window", label: "5-hour window" },
        { value: "weekly", label: "Weekly limit" },
      ],
    },
    usageStats: {
      type: "boolean",
      label: "Daily usage stats",
      description: "Record how much of the weekly limit each day uses, on this device. Click the ring for the history.",
      default: false,
    },
    retainDays: {
      type: "number",
      label: "Keep history for",
      description: "Days of usage history to keep.",
      default: 90,
      min: 7,
      max: 180,
      slider: true,
      unit: " days",
      showIf: (v) => !!v.usageStats,
    },
  },
  async start(ctx) {
    const gemini = ctx.use<GeminiApi>("gemini");
    const bar = ctx.use<ChatBarApi>("chatBar");
    const ui = ctx.use<UiApi>("ui");
    // Voyager HL: Google /u/N path slot only — NOT Firefox Multi-Account Container id.
    // GM storage (ctx.data) may be shared across containers in one profile; never show a
    // persisted reading as live truth until this page session verifies via capture/replay/DOM.
    const slotOf = () => {
      const fromPath = location.pathname.match(/^\/u\/(\d+)/)?.[1];
      if (fromPath !== undefined) return fromPath;
      const authuser = new URLSearchParams(location.search).get("authuser")?.trim() ?? "";
      return /^\d+$/.test(authuser) ? authuser : "0";
    };
    const usageKey = () => `usage:${slotOf()}`;
    const belongsHere = (u: Usage | null | undefined) =>
      !u || !u.accountKey || u.accountKey === accountKeyFromPath();
    let liveAccount = accountKeyFromPath();
    /** Set only after capture | replay | dom | rpc:* from this session. */
    let liveVerified = false;
    let usage: Usage | null = null;

    /** A number read before its reset time has passed is no longer true; treat it as unknown. */
    const live = (v: number | undefined, resetAt: number | undefined) => (resetAt && Date.now() > resetAt ? undefined : v);
    const stale = () => !!usage && [usage.windowResetAt, usage.weeklyResetAt].some((t) => t && Date.now() > t);
    const value = () => {
      if (!usage) return undefined;
      const w = live(usage.window, usage.windowResetAt);
      const k = live(usage.weekly, usage.weeklyResetAt);
      switch (ctx.settings.source) {
        case "window":
          return w;
        case "weekly":
          return k;
        default:
          return w === undefined ? k : k === undefined ? w : Math.max(w, k);
      }
    };

    function ring() {
      const v = value();
      const tone = v === undefined ? "currentColor" : v >= 90 ? "var(--ggpp-danger)" : v >= 70 ? "var(--ggpp-warn)" : "currentColor";
      const c = 2 * Math.PI * 7;
      return svg(
        "svg",
        { width: 18, height: 18, viewBox: "0 0 18 18", "aria-hidden": "true" },
        svg("circle", { cx: 9, cy: 9, r: 7, fill: "none", stroke: "currentColor", "stroke-opacity": 0.35, "stroke-width": 2 }),
        v !== undefined &&
          svg("circle", {
            cx: 9,
            cy: 9,
            r: 7,
            fill: "none",
            stroke: tone,
            "stroke-width": 2,
            "stroke-linecap": "round",
            "stroke-dasharray": `${(c * Math.min(100, v)) / 100} ${c}`,
            transform: "rotate(-90 9 9)",
          }),
      );
    }
    const uiLang = (): UsageUiLang => detectUsageUiLang();
    const fmt = (v?: number) => formatUsagePct(v);
    /**
     * 5h / weekly **used** % + locale reset.
     * Reset phrase: epochMs first; else parseable raw via resetTime; else omit
     * (unparseable DOM English is not locale-safe — do not pass through).
     */
    const lines = () => {
      if (!usage) return [];
      const lang = uiLang();
      const now = Date.now();
      const w = live(usage.window, usage.windowResetAt);
      const k = live(usage.weekly, usage.weeklyResetAt);
      const wReset = resolveResetDisplayPhrase({
        epochMs: usage.windowResetAt,
        rawText: usage.windowReset,
        nowMs: now,
        lang,
      });
      const kReset = resolveResetDisplayPhrase({
        epochMs: usage.weeklyResetAt,
        rawText: usage.weeklyReset,
        nowMs: now,
        lang,
      });
      return [
        formatWindowHoverLine(w, usage.window !== undefined, wReset, lang),
        formatWeeklyHoverLine(k, usage.weekly !== undefined, kReset, lang),
        ...(stale() ? [staleHint(lang)] : []),
      ];
    };
    // Daily log of the weekly limit, kept per Google account slot (/u/N or ?authuser=N).
    const statsKey = () => `stats:${slotOf()}`;
    let log = await ctx.data.get<Log>(statsKey(), []);
    const todayDelta = (): number | undefined => {
      if (!ctx.settings.usageStats) return undefined;
      const today = log.find((d) => d.date === dayKey(Date.now()));
      if (today) return used(today);
      // Stats on but no sample today yet — show +0 once weekly is known (same as prior).
      return usage?.weekly === undefined ? undefined : 0;
    };
    async function snapshot(u: Usage) {
      if (!ctx.settings.usageStats || u.weekly === undefined) return;
      // Another tab may have written since this one loaded.
      log = record(await ctx.data.get<Log>(statsKey(), []), u.weekly, u.weeklyResetAt, u.at, ctx.settings.retainDays);
      await ctx.data.set(statsKey(), log);
    }

    /** Short title/hover; overlay wired. No extra RPC on hover/focus. */
    const tooltip = () => {
      const lang = uiLang();
      const now = Date.now();
      return buildHoverTooltip({
        lang,
        liveVerified,
        hasUsage: !!usage,
        todayDelta: todayDelta(),
        statsEnabled: !!ctx.settings.usageStats,
        windowUsed: usage ? live(usage.window, usage.windowResetAt) : undefined,
        weeklyUsed: usage ? live(usage.weekly, usage.weeklyResetAt) : undefined,
        hadWindow: !!usage && usage.window !== undefined,
        hadWeekly: !!usage && usage.weekly !== undefined,
        windowResetEpochMs: usage?.windowResetAt,
        weeklyResetEpochMs: usage?.weeklyResetAt,
        windowResetRaw: usage?.windowReset,
        weeklyResetRaw: usage?.weeklyReset,
        nowMs: now,
        stale: stale(),
      });
    };

    ctx.cleanup(
      bar.register({
        id: "usageDisplay",
        icon: I.clock,
        // Accessible name must stay explicit — not an anonymous icon.
        get title() {
          return hoverTitle(uiLang());
        },
        order: 1,
        render: ring,
        text: () => (ctx.settings.showPercent ? fmt(value()) : ""),
        onClick: () => void refresh().then(openHistory),
      }),
    );

    const usageTip = createUsageTooltipController({
      shortAriaLabel: hoverTitle(uiLang()),
      getMessage: tooltip,
      className: "ggpp-ud-hover-card",
      mountContainer: () => ui.ensureLayer(),
      panelCssText:
        "position:fixed;z-index:2147483200;box-sizing:border-box;min-width:236px;max-width:min(288px,calc(100vw - 16px));padding:11px 13px 9px;border-radius:14px;background:var(--gem-sys-color--surface-container-high, var(--ggpp-surface-2, #282a2c));color:var(--gem-sys-color--on-surface, var(--ggpp-fg, #e3e3e3));border:1px solid var(--gem-sys-color--outline-variant, var(--ggpp-border, rgb(127 127 127 / 22%)));box-shadow:0 6px 20px rgb(0 0 0 / 28%);font:400 12px/16px var(--ggpp-font);white-space:normal;",
      renderContent(host) {
        const lang = uiLang();
        const now = Date.now();
        if (!liveVerified || !usage) {
          host.replaceChildren(
            h(
              "div",
              { class: "ggpp-ud-hc-head" },
              h("span", { class: "ggpp-ud-hc-title" }, hoverTitle(lang)),
            ),
            h("div", { class: "ggpp-ud-hc-wait" }, hoverWaiting(lang)),
            h(
              "div",
              { class: "ggpp-ud-hc-foot" },
              h("span", { class: "ggpp-ud-hc-foot-ic" }, icon(I.retry, 12)),
              h("span", { class: "ggpp-ud-hc-foot-txt" }, hoverFooter(lang)),
            ),
          );
          return;
        }

        const wUsed = live(usage.window, usage.windowResetAt);
        const kUsed = live(usage.weekly, usage.weeklyResetAt);
        const wReset = resolveResetDisplayPhrase({
          epochMs: usage.windowResetAt,
          rawText: usage.windowReset,
          nowMs: now,
          lang,
        });
        const kReset = resolveResetDisplayPhrase({
          epochMs: usage.weeklyResetAt,
          rawText: usage.weeklyReset,
          nowMs: now,
          lang,
        });

        const toneFor = (pct?: number) =>
          pct === undefined
            ? "var(--ggpp-accent, #8ab4f8)"
            : pct >= 90
              ? "var(--ggpp-danger, #f28b82)"
              : pct >= 70
                ? "var(--ggpp-warn, #fdd663)"
                : "var(--ggpp-accent, #8ab4f8)";

        const buildQuotaRow = (
          rowLabel: string,
          pct: number | undefined,
          hadVal: boolean,
          resetText: string | undefined,
        ) => {
          const isResetSince = pct === undefined && hadVal;
          const pctText = isResetSince
            ? (lang === "zh" ? "已重置" : "Reset")
            : formatUsagePct(pct);
          const clampW = pct === undefined ? 0 : Math.max(0, Math.min(100, pct));
          const tone = toneFor(pct);
          return h(
            "div",
            { class: "ggpp-ud-hc-metric" },
            h(
              "div",
              { class: "ggpp-ud-hc-metric-top" },
              h("span", { class: "ggpp-ud-hc-metric-lbl" }, rowLabel),
              h(
                "span",
                { class: "ggpp-ud-hc-metric-meta" },
                resetText ? h("span", { class: "ggpp-ud-hc-reset" }, resetText) : null,
                h(
                  "span",
                  {
                    class: "ggpp-ud-hc-pct",
                    style: pct !== undefined && pct >= 70 ? `color:${tone}` : undefined,
                  },
                  pctText,
                ),
              ),
            ),
            h(
              "div",
              { class: "ggpp-ud-hc-track" },
              h("div", {
                class: "ggpp-ud-hc-fill",
                style: `width:${clampW}%;background:${tone}`,
              }),
            ),
          );
        };

        const deltaBadge = ctx.settings.usageStats
          ? h(
              "span",
              { class: "ggpp-ud-hc-badge" },
              lang === "zh"
                ? `今日 ${formatSignedDelta(todayDelta())}`
                : `Today ${formatSignedDelta(todayDelta())}`,
            )
          : null;

        const cardNodes: Node[] = [
          h(
            "div",
            { class: "ggpp-ud-hc-head" },
            h("span", { class: "ggpp-ud-hc-title" }, hoverTitle(lang)),
            deltaBadge,
          ),
          h(
            "div",
            { class: "ggpp-ud-hc-list" },
            buildQuotaRow(lang === "zh" ? "5 小时窗口" : "5-hour window", wUsed, usage.window !== undefined, wReset),
            buildQuotaRow(lang === "zh" ? "每周额度" : "Weekly limit", kUsed, usage.weekly !== undefined, kReset),
          ),
        ];
        if (stale()) {
          cardNodes.push(h("div", { class: "ggpp-ud-hc-stale" }, staleHint(lang)));
        }
        cardNodes.push(
          h(
            "div",
            { class: "ggpp-ud-hc-foot" },
            h("span", { class: "ggpp-ud-hc-foot-ic" }, icon(I.retry, 12)),
            h("span", { class: "ggpp-ud-hc-foot-txt" }, hoverFooter(lang)),
          ),
        );
        host.replaceChildren(...cardNodes);
      },
      gapPx: 8,
      viewportMarginPx: 8,
      showDelayMs: 40,
      hideDelayMs: 80,
      preferredPlacement: "above",
      interactive: false,
    });
    usageTip.attach();
    ctx.cleanup(() => usageTip.detach());
    ctx.cleanup(gemini.watch(".ggpp-chatbar", () => usageTip.syncBars()));
    const refreshBar = () => {
      bar.refresh();
      usageTip.syncBars();
    };

    const usageUrl = () => `${gemini.newChatUrl().replace(/\/app$/, "")}/usage`;

    ctx.on("settings:usageDisplay", () => {
      // Turning stats on starts the log from the latest reading, if it is recent.
      if (usage && Date.now() - usage.at < 3_600_000 && !log.some((d) => d.date === dayKey(Date.now()))) void snapshot(usage).then(() => historyView?.());
      refreshBar();
      historyView?.();
    });

    const label = (date: string, short = false) => {
      if (date === dayKey(Date.now())) return dayLabelToday(uiLang());
      const [y, m, d] = date.split("-").map(Number);
      const t = new Date(y, m - 1, d);
      return short
        ? String(d)
        : t.toLocaleDateString(uiLang() === "zh" ? "zh-CN" : "en-US", { weekday: "short", month: "short", day: "numeric" });
    };

    /** Re-renders the open history modal, if any. */
    let historyView: (() => void) | null = null;

    function openHistory() {
      let selected = dayKey(Date.now());
      let pinRight = true;
      const current = h("div", { class: "ggpp-ud-now" });
      const body = h("div", { class: "ggpp-ud-stats" });
      const toggle = h(
        "div",
        { class: "ggpp-ud-toggle" },
        h("div", null, h("div", { class: "ggpp-ud-strong" }, statsToggleTitle(uiLang())), h("div", { class: "ggpp-muted" }, statsToggleHint(uiLang()))),
        ui.switch(ctx.settings.usageStats, (on) => ctx.setSetting("usageStats", on)),
      );

      const render = () => {
        current.replaceChildren(
          ...(liveVerified && usage ? lines() : [modalNoLive(uiLang())]).map((l) => h("div", null, l)),
          h("div", null, ui.button("Open usage page", () => (m.close(), gemini.navigate(usageUrl())), "ghost")),
        );
        if (!ctx.settings.usageStats) {
          body.replaceChildren(h("p", { class: "ggpp-muted" }, statsOffHint(uiLang())));
          return;
        }
        if (!log.length) {
          body.replaceChildren(h("p", { class: "ggpp-muted" }, statsEmptyHint(uiLang())));
          return;
        }
        const days = calendar(log, Date.now());
        if (!days.some((d) => d.date === selected)) selected = days[days.length - 1].date;
        const peak = Math.max(...days.map((d) => (d.day ? used(d.day) : 0)));
        const scale = Math.max(20, Math.ceil(peak / 10) * 10);
        const chart = h("div", { class: "ggpp-ud-chart", role: "listbox", tabindex: 0, "aria-label": "Usage by day" });
        for (const d of days) {
          const v = d.day ? used(d.day) : undefined;
          const on = d.date === selected;
          chart.append(
            h(
              "button",
              {
                class: `ggpp-ud-bar${on ? " ggpp-on" : ""}`,
                type: "button",
                role: "option",
                tabindex: -1,
                "aria-selected": String(on),
                "aria-label": `${label(d.date)}, ${signed(v)}`,
                dataset: { date: d.date },
                onclick: () => select(d.date),
              },
              h("span", { class: "ggpp-ud-val" }, v === undefined ? "" : signed(v)),
              h("span", { class: "ggpp-ud-track" }, h("span", { class: "ggpp-ud-fill", style: { height: v === undefined ? "0" : `max(2px, ${(v / scale) * 100}%)` } })),
              h("span", { class: "ggpp-ud-day" }, label(d.date, true)),
            ),
          );
        }
        chart.addEventListener("keydown", (e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          const i = days.findIndex((d) => d.date === selected) + (e.key === "ArrowLeft" ? -1 : 1);
          if (days[i]) select(days[i].date, true);
        });
        const stopPin = () => (pinRight = false);
        chart.addEventListener("pointerdown", stopPin);
        chart.addEventListener("wheel", stopPin, { passive: true });
        body.replaceChildren(chart, detail(days.find((d) => d.date === selected)!));
        const last = selected === days[days.length - 1].date;
        const place = () => {
          if (last && pinRight) chart.scrollLeft = chart.scrollWidth;
          else chart.querySelector<HTMLElement>(".ggpp-on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
        };
        for (const t of [0, 50, 200, 600]) setTimeout(place, t);
      };

      const select = (date: string, focus = false) => {
        selected = date;
        render();
        if (focus) body.querySelector<HTMLElement>(".ggpp-ud-chart")?.focus();
      };

      function detail({ date, day }: { date: string; day?: Day }) {
        const term = (name: string, v: string) => h("div", { class: "ggpp-ud-term" }, h("small", null, name), h("span", null, v));
        const pct = (v: number) => `${Math.round(v * 10) / 10}%`;
        const isToday = date === dayKey(Date.now());
        if (!day) return h("div", { class: "ggpp-ud-detail" }, h("div", { class: "ggpp-ud-strong" }, label(date)), h("p", { class: "ggpp-muted" }, nothingThatDay(uiLang())));
        const lang = uiLang();
        const formula = day.before
          ? [
              term(detailTermBefore(lang), signed(day.accrued)),
              h("span", null, "+"),
              term(detailTermAfter(lang), signed(Math.max(0, day.last - day.start))),
              h("span", null, "="),
              term(detailTermUsed(lang), signed(used(day))),
            ]
          : [
              term(isToday ? detailTermCurrent(lang) : detailTermLast(lang), pct(day.last)),
              h("span", null, "−"),
              term(detailTermStart(lang), pct(day.start)),
              h("span", null, "="),
              term(detailTermUsed(lang), signed(used(day))),
            ];
        return h(
          "div",
          { class: "ggpp-ud-detail" },
          h("div", { class: "ggpp-ud-strong" }, label(date)),
          h("div", { class: "ggpp-ud-formula" }, formula),
          day.before &&
            h(
              "div",
              { class: "ggpp-muted" },
              weeklyResetCaption(lang, pct(day.before.start), pct(day.before.end), pct(day.last)),
            ),
          isToday && h("p", { class: "ggpp-muted" }, todayBaselineExplain(lang)),
        );
      }

      const m = ui.modal({
        title: modalTitle(uiLang()),
        icon: I.clock,
        width: 460,
        content: [current, toggle, body],
        onClose: () => (historyView = null),
      });
      historyView = render;
      render();
    }

    ctx.css(`
      .ggpp-ud-now { display: grid; gap: 4px; margin-bottom: 12px; }
      .ggpp-ud-now > div:last-child { margin-top: 4px; }
      .ggpp-ud-toggle { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 0; border-top: 1px solid var(--ggpp-border-soft); }
      .ggpp-ud-strong { font-weight: 600; }
      .ggpp-ud-stats { display: grid; gap: 12px; }
      .ggpp-ud-chart { display: flex; gap: 4px; height: 9.25rem; overflow-x: auto; padding: 4px 2px; border-radius: 12px; outline: none; }
      .ggpp-ud-chart:focus-visible { box-shadow: 0 0 0 2px var(--ggpp-accent); }
      .ggpp-ud-bar { all: unset; box-sizing: border-box; flex: 0 0 2.25rem; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 4px 0; border-radius: 10px; cursor: pointer; color: var(--ggpp-fg-2); font-size: 11px; }
      .ggpp-ud-bar:hover { background: var(--ggpp-hover); }
      .ggpp-ud-bar.ggpp-on { background: var(--ggpp-accent-soft); color: var(--ggpp-fg); font-weight: 700; }
      .ggpp-ud-val { height: 14px; opacity: .6; white-space: nowrap; }
      .ggpp-ud-bar.ggpp-on .ggpp-ud-val { opacity: 1; }
      .ggpp-ud-track { flex: 1; width: 12px; display: flex; align-items: flex-end; }
      .ggpp-ud-fill { width: 100%; border-radius: 4px 4px 2px 2px; background: var(--ggpp-accent); opacity: .55; }
      .ggpp-ud-bar.ggpp-on .ggpp-ud-fill { opacity: 1; }
      .ggpp-ud-detail { display: grid; gap: 8px; }
      .ggpp-ud-formula { display: flex; align-items: flex-end; gap: 10px; }
      .ggpp-ud-term { display: grid; gap: 2px; }
      .ggpp-ud-term small { color: var(--ggpp-fg-2); font-size: 11px; }
      .ggpp-ud-term span { font-size: 18px; font-weight: 600; }
      .ggpp-ud-diag { display: grid; gap: 8px; padding: 12px 0; border-top: 1px solid var(--ggpp-border-soft); }
      .ggpp-ud-diag-dl { display: grid; grid-template-columns: minmax(8rem, 12rem) 1fr; gap: 4px 12px; margin: 0; font-size: 12px; }
      .ggpp-ud-diag-dl dt { margin: 0; color: var(--ggpp-fg-2); }
      .ggpp-ud-diag-dl dd { margin: 0; font-family: ui-monospace, monospace; word-break: break-all; }
      .ggpp-ud-diag-actions { display: flex; gap: 8px; flex-wrap: wrap; }
      .ggpp-ud-composer-diag { display: grid; gap: 6px; padding: 8px 0 4px; border-top: 1px solid var(--ggpp-border-soft); }
      .ggpp-ud-hover-card { backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); }
      .ggpp-ud-hc-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
      .ggpp-ud-hc-title { font-size: 12.5px; font-weight: 600; letter-spacing: 0.01em; color: var(--gem-sys-color--on-surface, var(--ggpp-fg, #e3e3e3)); }
      .ggpp-ud-hc-badge { font-size: 11px; font-weight: 600; line-height: 16px; padding: 1px 7px; border-radius: 999px; background: var(--ggpp-accent-soft, rgb(138 180 248 / 16%)); color: var(--ggpp-accent, #8ab4f8); font-variant-numeric: tabular-nums; white-space: nowrap; }
      .ggpp-ud-hc-list { display: grid; gap: 8px; }
      .ggpp-ud-hc-metric { display: grid; gap: 4px; }
      .ggpp-ud-hc-metric-top { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
      .ggpp-ud-hc-metric-lbl { font-size: 12px; font-weight: 500; color: var(--gem-sys-color--on-surface, var(--ggpp-fg, #e3e3e3)); white-space: nowrap; }
      .ggpp-ud-hc-metric-meta { display: inline-flex; align-items: baseline; gap: 6px; white-space: nowrap; }
      .ggpp-ud-hc-reset { font-size: 11px; color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-3, #9aa0a6)); }
      .ggpp-ud-hc-pct { font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--gem-sys-color--on-surface, var(--ggpp-fg, #e3e3e3)); min-width: 28px; text-align: right; }
      .ggpp-ud-hc-track { height: 4px; width: 100%; border-radius: 999px; background: color-mix(in srgb, currentColor 13%, transparent); overflow: hidden; }
      .ggpp-ud-hc-fill { height: 100%; border-radius: 999px; transition: width 0.18s ease; }
      @media (prefers-reduced-motion: reduce) { .ggpp-ud-hc-fill { transition: none; } }
      .ggpp-ud-hc-wait, .ggpp-ud-hc-stale { font-size: 11.5px; color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #c4c7c5)); margin-top: 2px; }
      .ggpp-ud-hc-stale { margin-top: 6px; color: var(--ggpp-warn, #fdd663); }
      .ggpp-ud-hc-foot { display: flex; align-items: center; gap: 5px; margin-top: 9px; padding-top: 7px; border-top: 1px solid var(--gem-sys-color--outline-variant, var(--ggpp-border-soft, rgb(127 127 127 / 18%))); font-size: 11px; line-height: 14px; color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-3, #9aa0a6)); }
      .ggpp-ud-hc-foot-ic { display: inline-flex; align-items: center; justify-content: center; opacity: 0.82; flex: none; }
      .ggpp-ud-hc-foot-txt { white-space: nowrap; }
    `);
    async function applyUsage(next: Usage, source: string) {
      const stamped = { ...next, accountKey: next.accountKey ?? accountKeyFromPath() };
      if (!belongsHere(stamped)) return;
      // Provenance tag only — never log tokens / wrb bodies.
      const same =
        usage &&
        liveVerified &&
        usage.window === stamped.window &&
        usage.weekly === stamped.weekly &&
        usage.windowResetAt === stamped.windowResetAt &&
        usage.weeklyResetAt === stamped.weeklyResetAt;
      if (same && Date.now() - usage!.at < 60_000) return;
      usage = stamped;
      liveVerified = true;
      if (source === "dom" || source.startsWith("dom")) {
        const aid = noteUsageDiagAttempt(null);
        noteUsageDiagResult({
          attemptId: aid,
          ok: true,
          source: "dom",
          dailyParsed: stamped.window !== undefined,
          weeklyParsed: stamped.weekly !== undefined,
        });
      }
      // Optional same-slot hint for other tabs; UI does not trust this on cold start.
      try {
        await ctx.data.set(usageKey(), usage);
      } catch {}
      void snapshot(stamped);
      ctx.log.info(`usage from ${source}: 5-hour ${stamped.window ?? "?"}%, weekly ${stamped.weekly ?? "?"}%`);
      refreshBar();
      historyView?.();
      diagPanelDraw?.();
    }

    let replaying = false;
    /** Re-render settings diagnostics panel; opening it must NOT trigger RPC. */
    let diagPanelDraw: (() => void) | null = null;
    async function refreshFromRpc(reason: string) {
      if (replaying) {
        noteUsageDiagSkip("busy");
        diagPanelDraw?.();
        return;
      }
      if (document.hidden) {
        noteUsageDiagSkip("hidden");
        diagPanelDraw?.();
        return;
      }
      replaying = true;
      diagPanelDraw?.();
      try {
        const { metrics, error } = await replayUsage();
        if (metrics) {
          const next = fromMetrics(metrics);
          if (next) await applyUsage(next, `rpc:${reason}`);
        } else if (error && error !== "parse-miss") {
          ctx.log.debug(`usage rpc refresh (${reason}): ${error}`);
        }
      } finally {
        replaying = false;
        diagPanelDraw?.();
      }
    }

    // Storage pull + Voyager-style batchexecute replay (real tokens / real response only).
    async function refresh() {
      log = await ctx.data.get<Log>(statsKey(), []);
      // Do not hydrate ring numbers from GM/local cache — may be another Firefox container.
      await refreshFromRpc("refresh");
    }

    // Shown inside the plugin's settings dialog (Plugins → UsageDisplay → gear).
    ctx.provide("panel:usageDisplay", (el: HTMLElement) => {
      const draw = () => {
        const chatBarButtonPresent = !!document.querySelector('button.ggpp-chatbar-btn[data-ggpp-button="usageDisplay"]');
        // Read-only sample — getUsageDiagnostics does not replay.
        const diag: UsageDiagnostics = getUsageDiagnostics({ chatBarButtonPresent });
        const rows = usageDiagDisplayRows(diag);
        const isZh = detectUsageUiLang() === "zh";
        const refreshLabel = isZh ? "刷新用量" : "Refresh usage";
        const clearLabel = isZh ? "清空历史记录" : "Clear usage history";
        const diagTitle = isZh ? "用量与界面只读诊断" : "Read-only diagnostics";
        const diagHint = isZh
          ? "仅显示本机采样状态；点击「刷新用量」才会重新拉取。"
          : "Local read-only snapshot; click Refresh usage above to re-query.";

        const refreshBtn = h(
          "button",
          {
            class: "ggpp-btn ggpp-btn-primary",
            type: "button",
            "data-ggpp-tooltip": refreshLabel,
            "data-ggpp-tooltip-pos": "above",
            "aria-label": refreshLabel,
            disabled: replaying || undefined,
            onclick: () => {
              // Explicit manual refresh only — same mutex path as ring click.
              void refreshFromRpc("settings-refresh");
            },
          },
          refreshLabel,
        );

        const clear = ui.button(
          clearLabel,
          async () => {
            const ok = await ui.confirm({
              title: clearLabel,
              body: isZh
                ? "确认删除本机记录的每日用量历史？此操作无法撤销。"
                : "Delete all locally recorded daily usage? This cannot be undone.",
              confirm: isZh ? "清空" : "Clear",
              danger: true,
            });
            if (!ok) return;
            log = [];
            await ctx.data.set(statsKey(), log);
            draw();
          },
          "default",
        );
        clear.disabled = !log.length;
        clear.setAttribute("data-ggpp-tooltip", clearLabel);
        clear.setAttribute("data-ggpp-tooltip-pos", "above");
        clear.setAttribute("aria-label", clearLabel);

        const diagTable = h(
          "div",
          {
            class: "ggpp-ud-diag",
            role: "table",
            "aria-label": diagTitle,
          },
          h("p", { class: "ggpp-muted" }, diagHint),
          h(
            "dl",
            { class: "ggpp-ud-diag-dl" },
            ...rows.flatMap((r) => [h("dt", { dataset: { diagKey: r.key } }, r.label), h("dd", { dataset: { diagKey: r.key } }, r.value)]),
          ),
        );

        // Hook for composer appearance helper (other thread). Present only when export exists — no guessed API.
        const composerSlot = h("div", {
          class: "ggpp-ud-composer-diag",
          "aria-label": "Composer appearance diagnostics slot",
        });
        fillComposerAppearanceSlot(composerSlot);

        const diagDetails = h(
          "details",
          { class: "ggpp-ud-diag-details", style: "margin-top: 10px;" },
          h("summary", { class: "ggpp-muted", style: "cursor: pointer; user-select: none;" }, diagTitle),
          diagTable,
          composerSlot,
        );

        const hist = h(
          "div",
          { class: "ggpp-ud-toggle" },
          h(
            "span",
            { class: "ggpp-muted" },
            isZh ? `已记录 ${log.length} 天` : `${log.length} recorded day(s).`,
          ),
          h("div", { style: "display: inline-flex; gap: 8px; align-items: center;" }, refreshBtn, clear),
        );

        el.replaceChildren(hist, diagDetails);
      };
      diagPanelDraw = draw;
      draw();
    });

    async function onAccountMaybeChanged() {
      const next = accountKeyFromPath();
      if (next === liveAccount) return;
      liveAccount = next;
      bumpUsageGeneration();
      liveVerified = false;
      usage = null; // unknown until this slot's live capture/replay/DOM
      log = await ctx.data.get<Log>(statsKey(), []);
      refreshBar();
      historyView?.();
      void refreshFromRpc("account-switch");
    }

    // On the usage page itself: DOM text fallback (Voyager also verifies via DOM).
    ctx.cleanup(
      // Older pages wrap the numbers in usage-metrics-window; since 2026-10 the page is a "route island"
      // with generated class names, so only its text can be relied on.
      gemini.watch("usage-metrics-window, declared-route-island-page", (box) => {
        const read = () => {
          if (!/\/usage\/?$/.test(location.pathname)) return false;
          const next = parse(box.innerText);
          if (next.window === undefined && next.weekly === undefined) return false;
          void applyUsage(next, "dom");
          return true;
        };
        const t = setInterval(read, 1000);
        return () => {
          clearInterval(t);
          read();
        };
      }),
    );

    // MAIN-world capture on /usage (and replay results / post-generation refresh).
    ctx.cleanup(
      onUsageEvent((ev) => {
        if (ev.accountKey && ev.accountKey !== accountKeyFromPath()) return;
        if (ev.kind === "capture" || ev.kind === "replay") {
          if (!ev.metrics) return;
          const next = fromMetrics(ev.metrics);
          if (next) void applyUsage(next, ev.kind);
          return;
        }
        if (ev.kind === "generation-complete") {
          // Usage changes after a send; Voyager refreshes then too.
          void refreshFromRpc("generation-complete");
        }
      }),
    );

    // Numbers from another tab arrive through shared storage (data:changed now emitted by runtime data.set).
    ctx.on("data:changed", ({ key, value }: { key: string; value: Usage | null }) => {
      if (key === `usageDisplay:${statsKey()}` && Array.isArray(value)) {
        log = value;
        historyView?.();
        return;
      }
      // Ignore cross-tab usage percentage caches — GM may cross Firefox containers.
      void value;
      void key;
    });

    ctx.on("gemini:route", () => void onAccountMaybeChanged());
    document.addEventListener("visibilitychange", () => !document.hidden && void refresh(), { signal: ctx.signal });
    ctx.setInterval(() => {
      void onAccountMaybeChanged();
      if (!document.hidden) void refresh();
    }, REFRESH_MS);
    // First paint: try RPC once (default recipe jSf9Qc works for many accounts; capture upgrades it).
    void refreshFromRpc("start");
  },
});
