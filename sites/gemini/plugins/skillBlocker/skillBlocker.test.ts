import { describe, expect, test } from "bun:test";
import { findSkillRowContainer } from "./index";

class FakeEl {
  tagName: string;
  id: string;
  className: string;
  parentElement: FakeEl | null = null;
  rect: { width: number; height: number };

  constructor(tag: string, opts: { id?: string; className?: string; width?: number; height?: number } = {}) {
    this.tagName = tag.toUpperCase();
    this.id = opts.id ?? "";
    this.className = opts.className ?? "";
    this.rect = { width: opts.width ?? 240, height: opts.height ?? 36 };
  }

  getBoundingClientRect() {
    return this.rect;
  }

  matches(selector: string): boolean {
    return selector
      .split(",")
      .map((s) => s.trim())
      .some((part) => {
        if (part === "button[id^='at-mentions-v2-item-']") {
          return this.tagName === "BUTTON" && this.id.startsWith("at-mentions-v2-item-");
        }
        if (part === "[role='menuitem']") return false;
        return this.tagName.toLowerCase() === part.toLowerCase();
      });
  }
}

describe("skillBlocker Island UI row resolution", () => {
  test("prefers enclosing button[id^='at-mentions-v2-item-'] over inner Tailwind flex items-center wrapper", () => {
    const prevDoc = (globalThis as any).document;
    (globalThis as any).document = { body: {}, documentElement: { clientWidth: 1280 } };
    try {
      const btn = new FakeEl("button", { id: "at-mentions-v2-item-7", className: "w-full px-3" });
      const innerFlex = new FakeEl("div", { className: "flex items-center gap-2" });
      const labelSpan = new FakeEl("span", { className: "truncate" });
      innerFlex.parentElement = btn;
      labelSpan.parentElement = innerFlex;

      const resolved = findSkillRowContainer(labelSpan as unknown as HTMLElement);
      expect(resolved).toBe(btn as unknown as HTMLElement);
    } finally {
      (globalThis as any).document = prevDoc;
    }
  });

  test("ignores Tailwind items-center/flex-row tokens when falling back to cardish class matching", () => {
    const prevDoc = (globalThis as any).document;
    (globalThis as any).document = { body: {}, documentElement: { clientWidth: 1280 } };
    try {
      const card = new FakeEl("div", { className: "skill-card p-3", width: 260, height: 120 });
      const innerRow = new FakeEl("div", { className: "flex flex-row items-center gap-2", width: 220, height: 24 });
      const title = new FakeEl("span", { className: "font-medium", width: 120, height: 20 });
      innerRow.parentElement = card;
      title.parentElement = innerRow;

      const resolved = findSkillRowContainer(title as unknown as HTMLElement);
      expect(resolved).toBe(card as unknown as HTMLElement);
    } finally {
      (globalThis as any).document = prevDoc;
    }
  });
});
