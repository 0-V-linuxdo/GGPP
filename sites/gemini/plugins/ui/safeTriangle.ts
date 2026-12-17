/**
 * Safe-triangle (menu-aim) geometry & grace controller for nested flyout menus.
 *
 * When a submenu is open to the right or left of a parent menu, moving the pointer
 * diagonally from the active trigger row toward a submenu item crosses sibling rows.
 * Closing or switching the submenu immediately on sibling `pointerenter` makes the
 * diagonal path impossible ("death triangle"). This helper keeps the open submenu
 * alive while the pointer stays inside the triangle formed by the exit point and the
 * submenu's near edge, committing the deferred action if the pointer leaves the
 * triangle or pauses on a sibling item.
 */

export interface Point {
  x: number;
  y: number;
}

export interface RectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function cross(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

/** Inclusive point-in-triangle test using signed cross products. */
export function pointInTriangle(p: Point, a: Point, b: Point, c: Point): boolean {
  const d1 = cross(p, a, b);
  const d2 = cross(p, b, c);
  const d3 = cross(p, c, a);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

/**
 * Returns true if `point` is inside `submenuRect` or within the safe triangle
 * from `origin` to the near vertical edge of `submenuRect` (padded vertically by `pad`).
 */
export function isPointInSafeTriangle(
  point: Point,
  origin: Point,
  submenuRect: RectLike,
  pad = 12,
): boolean {
  if (submenuRect.right <= submenuRect.left || submenuRect.bottom <= submenuRect.top) return false;
  if (
    point.x >= submenuRect.left &&
    point.x <= submenuRect.right &&
    point.y >= submenuRect.top &&
    point.y <= submenuRect.bottom
  ) {
    return true;
  }

  // Submenu is to the right of the origin.
  if (submenuRect.left >= origin.x - 4) {
    if (point.x < origin.x - 4) return false;
    const nearX = Math.max(submenuRect.left, origin.x);
    return pointInTriangle(
      point,
      origin,
      { x: nearX, y: submenuRect.top - pad },
      { x: nearX, y: submenuRect.bottom + pad },
    );
  }

  // Submenu is to the left of the origin.
  if (submenuRect.right <= origin.x + 4) {
    if (point.x > origin.x + 4) return false;
    const nearX = Math.min(submenuRect.right, origin.x);
    return pointInTriangle(
      point,
      origin,
      { x: nearX, y: submenuRect.top - pad },
      { x: nearX, y: submenuRect.bottom + pad },
    );
  }

  return false;
}

export interface SafeTriangleGuard {
  /** Update the triangle apex (call when pointer enters/moves over an active submenu trigger). */
  markOrigin(x: number, y: number): void;
  /** Feed pointer movement; commits immediately if pointer exits the safe triangle. */
  onMove(x: number, y: number): void;
  /** Defer `commit` while the pointer aims toward `getTargetEl()`, otherwise run immediately. */
  deferOrRun(getTargetEl: () => { getBoundingClientRect(): RectLike } | null | undefined, commit: () => void, point?: Point): void;
  /** Cancel any pending deferred close/switch (call when entering the submenu or active trigger). */
  cancel(): void;
  /** Clear both pending action and stored origin (call when all menus close). */
  reset(): void;
}

export function createSafeTriangleGuard(opts: {
  graceMs?: number;
  pad?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
} = {}): SafeTriangleGuard {
  const graceMs = opts.graceMs ?? 260;
  const pad = opts.pad ?? 12;
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));

  let origin: Point | null = null;
  let lastPoint: Point | null = null;
  let timer: unknown = null;
  let pending: {
    getTargetEl: () => { getBoundingClientRect(): RectLike } | null | undefined;
    commit: () => void;
    origin: Point;
  } | null = null;

  const cancel = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    pending = null;
  };

  const commitPending = () => {
    const fn = pending?.commit;
    cancel();
    fn?.();
  };

  const armTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(commitPending, graceMs);
  };

  return {
    markOrigin(x: number, y: number) {
      origin = { x, y };
      lastPoint = { x, y };
    },
    onMove(x: number, y: number) {
      const curr = { x, y };
      lastPoint = curr;
      if (!pending) return;
      const target = pending.getTargetEl();
      if (!target) {
        commitPending();
        return;
      }
      const rect = target.getBoundingClientRect();
      if (isPointInSafeTriangle(curr, pending.origin, rect, pad)) {
        armTimer();
      } else {
        commitPending();
      }
    },
    deferOrRun(getTargetEl, commit, point) {
      if (point) lastPoint = point;
      const target = getTargetEl();
      if (!target) {
        cancel();
        commit();
        return;
      }
      const curr = point ?? lastPoint;
      const apex = origin ?? curr;
      const rect = target.getBoundingClientRect();
      if (curr && apex && isPointInSafeTriangle(curr, apex, rect, pad)) {
        pending = { getTargetEl, commit, origin: apex };
        armTimer();
        return;
      }
      cancel();
      commit();
    },
    cancel,
    reset() {
      cancel();
      origin = null;
      lastPoint = null;
    },
  };
}
