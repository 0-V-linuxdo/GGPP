import { immersiveTimestampHideCss } from "../gemini/taskLayout";

export const MESSAGE_TIMESTAMPS_CSS = `
      :is(user-query, [data-test-id="user-query"], [data-testid="user-query"], model-response, [data-test-id="model-response"], [data-testid="model-response"])[data-ggpp-ts]::before {
        content: attr(data-ggpp-ts); display: block; font: 400 11px/16px var(--ggpp-font);
        font-variant-numeric: tabular-nums;
        color: var(--gem-sys-color--on-surface-variant, var(--ggpp-fg-2, #444746)); opacity: .8; margin-bottom: .125rem;
      }
      /* Prompts: reserve 18px top headroom inside the host so ::before never protrudes into a clipping ancestor. */
      :is(user-query, [data-test-id="user-query"], [data-testid="user-query"])[data-ggpp-ts] { position: relative; padding-top: 18px !important; overflow: visible !important; }
      :is(user-query, [data-test-id="user-query"], [data-testid="user-query"])[data-ggpp-ts]::before { position: absolute; right: var(--ggpp-ts-end, 0px); top: var(--ggpp-ts-top, 0px); margin: 0; white-space: nowrap; z-index: 2; pointer-events: none; }
      :is(model-response, [data-test-id="model-response"], [data-testid="model-response"])[data-ggpp-ts]::before { padding-inline-start: var(--ggpp-ts-start, 0px); white-space: nowrap; visibility: hidden; pointer-events: none; }
      :is(model-response, [data-test-id="model-response"], [data-testid="model-response"])[data-ggpp-ts][data-ggpp-ts-ready="1"]::before { visibility: visible; }
      @media print { :is(user-query, [data-test-id="user-query"], [data-testid="user-query"], model-response, [data-test-id="model-response"], [data-testid="model-response"])[data-ggpp-ts]::before { display: none; } }
      ${immersiveTimestampHideCss()} { display: none !important; }
    `;
