import { describe, expect, test } from "bun:test";
import { buildWiderChatCss } from "./index";

describe("widerChat Neon Island & live CSS generation", () => {
  test("widens Neon Island intermediate 85% user-bubble wrapper and supports both data-test-id and data-testid", () => {
    const css = buildWiderChatCss({ width: 84, fullUserBubble: true });
    expect(css).toContain("max-width: 84rem !important;");
    expect(css).toContain('[data-test-id="model-response"]');
    expect(css).toContain('[data-testid="model-response"]');
    expect(css).toContain("[data-test-id='user-query']");
    expect(css).toContain("[data-testid='user-query']");
    expect(css).toContain("[data-test-id='user-prompt-bubble']");
    expect(css).toContain("[data-ggpp-wide-bubble='1']");
    expect(css).not.toContain(":has(");
  });

  test("omits user bubble max-width override when fullUserBubble is false and clamps invalid widths", () => {
    const css = buildWiderChatCss({ width: "bad", fullUserBubble: false });
    expect(css).toContain("max-width: 64rem !important;");
    expect(css).not.toContain("user-prompt-bubble");
  });

  test("widens thinking headers, subagent status rows, action bars, and fallback rows uniformly across Neon Island and Legacy Angular", () => {
    const css = buildWiderChatCss({ width: 88, fullUserBubble: true });
    expect(css).toContain("spark-thinking-steps");
    expect(css).toContain("message-actions");
    expect(css).toContain('[data-testid="structured-thinking-card"]');
    expect(css).toContain('[data-testid="subagents-status-row"]');
    expect(css).toContain('[data-testid="chat-response-action-bar"]');
    expect(css).toContain(".ggpp-fallback-action-bar");
    expect(css).toContain(".ggpp-timer-fallback-row");
    expect(css).toContain("[data-ggpp-wide-bubble='1']");
  });
});
