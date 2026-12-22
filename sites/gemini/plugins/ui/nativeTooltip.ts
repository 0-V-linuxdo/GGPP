export type TooltipPlacement = "above" | "below" | "right" | "left";

export interface RectLike {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export function isCollapsedSidenav(nav: Element | null | undefined): boolean {
  if (!nav) return false;
  const attr = nav.getAttribute?.("data-ggpp-sidenav-collapsed");
  if (attr === "1") return true;
  if (attr === "0") return false;
  const nativeCollapsed = nav.getAttribute?.("data-collapsed");
  if (nativeCollapsed === "true") return true;
  if (nativeCollapsed === "false") return false;
  const width = typeof nav.getBoundingClientRect === "function" ? nav.getBoundingClientRect().width : 0;
  return width > 0 && width <= 120;
}

export function resolvePreferredPlacement(
  anchor: Element,
  explicit?: string | null,
): TooltipPlacement {
  if (
    isCollapsedSidenav(anchor.closest?.("[data-test-id='side-nav'], [data-testid='side-nav']")) ||
    isCollapsedSidenav(anchor.closest?.("side-navigation-content, [data-sidenav-island-root], bard-sidenav"))
  ) {
    return "right";
  }
  if (explicit === "above" || explicit === "below" || explicit === "right" || explicit === "left") {
    return explicit;
  }
  if (anchor.closest?.("top-bar-actions, [data-testid='chat-mobile-header']")) return "below";
  if (
    anchor.closest?.("[data-header-mode]") &&
    !anchor.closest?.(
      "[data-chat-scrollport], [data-chat-composer-dock], [data-chat-island-root], [data-chat-container], side-navigation-content, [data-sidenav-island-root], bard-sidenav, [data-test-id='side-nav'], [data-testid='side-nav']",
    )
  ) {
    return "below";
  }
  return "above";
}

export function computeNativeTooltipPosition(opts: {
  anchor: RectLike;
  tooltip: { width: number; height: number };
  viewport: { width: number; height: number };
  placement: TooltipPlacement;
  gap?: number;
  margin?: number;
}): { top: number; left: number; placement: TooltipPlacement } {
  const { anchor, tooltip, viewport, gap = 8, margin = 8 } = opts;
  let placement = opts.placement;

  const clampX = (x: number) =>
    Math.round(Math.min(Math.max(margin, x), Math.max(margin, viewport.width - tooltip.width - margin)));
  const clampY = (y: number) =>
    Math.round(Math.min(Math.max(margin, y), Math.max(margin, viewport.height - tooltip.height - margin)));

  if (placement === "above" && anchor.top - gap - tooltip.height < margin && anchor.bottom + gap + tooltip.height <= viewport.height - margin) {
    placement = "below";
  } else if (placement === "below" && anchor.bottom + gap + tooltip.height > viewport.height - margin && anchor.top - gap - tooltip.height >= margin) {
    placement = "above";
  } else if (placement === "right" && anchor.right + gap + tooltip.width > viewport.width - margin && anchor.left - gap - tooltip.width >= margin) {
    placement = "left";
  } else if (placement === "left" && anchor.left - gap - tooltip.width < margin && anchor.right + gap + tooltip.width <= viewport.width - margin) {
    placement = "right";
  }

  if (placement === "right") {
    return {
      placement,
      left: clampX(anchor.right + gap),
      top: clampY(anchor.top + (anchor.height - tooltip.height) / 2),
    };
  }
  if (placement === "left") {
    return {
      placement,
      left: clampX(anchor.left - gap - tooltip.width),
      top: clampY(anchor.top + (anchor.height - tooltip.height) / 2),
    };
  }
  if (placement === "below") {
    return {
      placement,
      left: clampX(anchor.left + (anchor.width - tooltip.width) / 2),
      top: clampY(anchor.bottom + gap),
    };
  }
  return {
    placement: "above",
    left: clampX(anchor.left + (anchor.width - tooltip.width) / 2),
    top: clampY(anchor.top - gap - tooltip.height),
  };
}
