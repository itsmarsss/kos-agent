import { useEffect, useRef, useState, type TouchEvent } from "react";

/** How long after a finger lifts its press is told: until then the row under it is the one it was on. */
export const LIFT_MS = 350;

/**
 * A list as it was while a finger is on it, so nothing it is about to press
 * moves from under it: what came meanwhile is drawn once the finger is off,
 * its press told, and nothing else holds it (`holds`: a row's menu is open).
 * Another list asked for (`of`: its filter, its search) is drawn at once.
 */
export function useUnderFinger<T>(now: T, of: string, holds: boolean): { shown: T; touch: { onTouchStart: () => void; onTouchEnd: (e: TouchEvent) => void; onTouchCancel: (e: TouchEvent) => void } } {
  const [down, setDown] = useState(false);
  const lift = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(lift.current), []);
  const kept = useRef({ of, list: now });
  if (!(down || holds) || kept.current.of !== of) kept.current = { of, list: now };
  const off = (e: TouchEvent): void => {
    if (e.touches.length > 0) return;
    clearTimeout(lift.current);
    lift.current = setTimeout(() => setDown(false), LIFT_MS);
  };
  return {
    shown: kept.current.list,
    touch: {
      onTouchStart: () => {
        clearTimeout(lift.current);
        setDown(true);
      },
      onTouchEnd: off,
      onTouchCancel: off,
    },
  };
}
