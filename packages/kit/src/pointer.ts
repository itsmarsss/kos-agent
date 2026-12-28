/**
 * Whether the pointer's last event moved it. A browser tells of a still
 * pointer too, each time something comes or scrolls under it, and that is no
 * pointing: a list lights the row under the pointer, and goes on by itself
 * under a resting one, only for a pointer that was moved there. By a pixel or
 * more: one still is told of again with its place rounded.
 */
let at: { x: number; y: number } | undefined;
let moved = false;

if (typeof window !== "undefined") {
  for (const kind of ["pointermove", "pointerdown"] as const)
    window.addEventListener(
      kind,
      (e) => {
        moved = at !== undefined && Math.hypot(e.clientX - at.x, e.clientY - at.y) >= 1;
        if (moved || !at) at = { x: e.clientX, y: e.clientY };
      },
      { capture: true, passive: true },
    );
}

/** For a `pointermove` handler: true when the pointer is elsewhere than it was last heard. */
export const pointerMoved = (): boolean => moved;
