import { expect, test } from "bun:test";
import { createSafeTriangleGuard, isPointInSafeTriangle, pointInTriangle } from "./safeTriangle";

test("pointInTriangle detects interior, edge, and exterior points", () => {
  const a = { x: 0, y: 0 };
  const b = { x: 100, y: -100 };
  const c = { x: 100, y: 100 };
  expect(pointInTriangle({ x: 50, y: 0 }, a, b, c)).toBe(true);
  expect(pointInTriangle({ x: 50, y: -40 }, a, b, c)).toBe(true);
  expect(pointInTriangle({ x: 50, y: 50 }, a, b, c)).toBe(true);
  expect(pointInTriangle({ x: 20, y: -80 }, a, b, c)).toBe(false);
  expect(pointInTriangle({ x: -10, y: 0 }, a, b, c)).toBe(false);
});

test("isPointInSafeTriangle protects diagonal movement toward right-hand and left-hand submenus", () => {
  // Right-hand tall submenu extending far above the trigger row (Plugin settings -> BetterLinks).
  const rightSub = { left: 220, right: 440, top: 40, bottom: 600 };
  const origin = { x: 140, y: 560 };

  // Moving diagonally up-right across sibling items (Quick CSS, Themes, Plugins) stays protected.
  expect(isPointInSafeTriangle({ x: 160, y: 500 }, origin, rightSub)).toBe(true);
  expect(isPointInSafeTriangle({ x: 185, y: 380 }, origin, rightSub)).toBe(true);
  expect(isPointInSafeTriangle({ x: 210, y: 220 }, origin, rightSub)).toBe(true);
  // Entering the submenu itself is also safe.
  expect(isPointInSafeTriangle({ x: 240, y: 200 }, origin, rightSub)).toBe(true);

  // Moving straight up along the far left or leftward away from the submenu is NOT protected.
  expect(isPointInSafeTriangle({ x: 110, y: 480 }, origin, rightSub)).toBe(false);
  expect(isPointInSafeTriangle({ x: 135, y: 200 }, origin, rightSub)).toBe(false);

  // Left-hand flipped submenu.
  const leftSub = { left: 20, right: 200, top: 40, bottom: 500 };
  const rightOrigin = { x: 260, y: 460 };
  expect(isPointInSafeTriangle({ x: 230, y: 340 }, rightOrigin, leftSub)).toBe(true);
  expect(isPointInSafeTriangle({ x: 280, y: 340 }, rightOrigin, leftSub)).toBe(false);
});

test("createSafeTriangleGuard defers close on diagonal path, cancels on submenu enter, and commits on exit or timeout", () => {
  const timers = new Map<number, () => void>();
  let nextId = 1;
  const guard = createSafeTriangleGuard({
    graceMs: 250,
    setTimer: (fn) => {
      const id = nextId++;
      timers.set(id, fn);
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id as number);
    },
  });

  const subTarget = {
    getBoundingClientRect: () => ({ left: 220, right: 440, top: 40, bottom: 600 }),
  };

  let closed = 0;
  guard.markOrigin(140, 560);

  // Diagonal move onto sibling item defers close.
  guard.deferOrRun(() => subTarget, () => closed++, { x: 165, y: 480 });
  expect(closed).toBe(0);
  expect(timers.size).toBe(1);

  // Continuing diagonally keeps it deferred.
  guard.onMove(195, 340);
  expect(closed).toBe(0);

  // Entering the submenu cancels the pending close completely.
  guard.cancel();
  expect(timers.size).toBe(0);
  expect(closed).toBe(0);

  // If user instead pauses on sibling item, grace timer commits.
  guard.markOrigin(140, 560);
  guard.deferOrRun(() => subTarget, () => closed++, { x: 165, y: 480 });
  expect(closed).toBe(0);
  for (const fn of [...timers.values()]) fn();
  expect(closed).toBe(1);

  // Moving away from the submenu commits immediately without waiting for timer.
  guard.markOrigin(140, 560);
  guard.deferOrRun(() => subTarget, () => closed++, { x: 165, y: 480 });
  expect(closed).toBe(1);
  guard.onMove(90, 480);
  expect(closed).toBe(2);
});
