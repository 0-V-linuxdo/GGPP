import { definePlugin } from "../../shims/types";
import { cssEditor } from "../../../../src/lib/cssEditor";
import { h } from "../../../../src/lib/dom";
import { I } from "../../../../src/lib/icons";
import type { SettingsUiApi } from "../settings";
import type { UiApi } from "../ui";

export default definePlugin({
  id: "quickCss",
  name: "QuickCSS",
  description: "Write CSS that applies to Gemini instantly as you type. Adds the Quick CSS tab.",
  tags: ["Appearance"],
  icon: I.code,
  enabledByDefault: true,
  updated: "2026-10-14",
  dependencies: ["settings", "ui"],
  async start(ctx) {
    const ui = ctx.use<UiApi>("ui");
    let css = await ctx.data.get("css", "");
    let on = await ctx.data.get("enabled", true);
    const style = ctx.css("");
    const apply = () => (style.textContent = on ? css : "");
    apply();
    let liveEditor: HTMLTextAreaElement | null = null;
    let liveSwitch: HTMLElement | null = null;
    ctx.on("data:changed", ({ key, value }: { key: string; value: unknown }) => {
      if (key === "quickCss:css") {
        css = typeof value === "string" ? value : "";
        if (liveEditor && liveEditor.value !== css) liveEditor.value = css;
        apply();
      } else if (key === "quickCss:enabled") {
        on = value === undefined ? true : Boolean(value);
        if (liveEditor) liveEditor.disabled = !on;
        if (liveSwitch) liveSwitch.setAttribute("aria-checked", String(on));
        apply();
      }
    });

    ctx.cleanup(
      ctx.use<SettingsUiApi>("settingsUI").registerTab({
        id: "quickcss",
        label: "Quick CSS",
        icon: I.code,
        order: 20,
        render(body) {
          const editor = cssEditor(css, (v) => {
            css = v;
            apply();
            void ctx.data.set("css", css);
          });
          liveEditor = editor;
          editor.disabled = !on;
          const sw = ui.switch(on, (v) => {
            on = v;
            editor.disabled = !v;
            apply();
            void ctx.data.set("enabled", v);
          });
          liveSwitch = sw;
          body.append(
            h(
              "div",
              { class: "ggpp-field ggpp-field-inline" },
              h(
                "div",
                { class: "ggpp-field-head" },
                h("div", { class: "ggpp-field-label" }, "Enable Quick CSS"),
                h("div", { class: "ggpp-field-desc" }, "Applies instantly as you type. Stored only on this device. Turn off to keep the code without applying it."),
              ),
              sw,
            ),
            editor,
          );
        },
      }),
    );
  },
});
