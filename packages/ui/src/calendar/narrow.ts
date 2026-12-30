import { useEffect, useState } from "react";

import { NARROW_PX } from "./range.js";

/** Under this a phone's bar has no room for three days' span. */
export const SMALL_PX = 360;

const under = (px: number): string => `(max-width: ${px - 1}px)`;

/** Whether the window is a phone's width, where the calendar opens as the list. */
export function isNarrow(px = NARROW_PX): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(under(px)).matches;
}

/** Whether the page is a phone's width, followed as the window changes. */
export function useNarrow(px = NARROW_PX): boolean {
  const [narrow, setNarrow] = useState(() => isNarrow(px));
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const mq = window.matchMedia(under(px));
    const change = (): void => setNarrow(mq.matches);
    mq.addEventListener?.("change", change);
    return () => mq.removeEventListener?.("change", change);
  }, [px]);
  return narrow;
}
