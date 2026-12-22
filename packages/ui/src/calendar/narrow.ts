import { useEffect, useState } from "react";

import { NARROW_PX } from "./range.js";

/** Whether the window is a phone's width, where the calendar opens as the list. */
export function isNarrow(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(`(max-width: ${NARROW_PX - 1}px)`).matches;
}

/** Whether the page is a phone's width, followed as the window changes. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(isNarrow);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const mq = window.matchMedia(`(max-width: ${NARROW_PX - 1}px)`);
    const change = (): void => setNarrow(mq.matches);
    mq.addEventListener?.("change", change);
    return () => mq.removeEventListener?.("change", change);
  }, []);
  return narrow;
}
