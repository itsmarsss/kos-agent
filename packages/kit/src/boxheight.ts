import { useEffect, type RefObject } from "react";

import { EASE } from "@kos/shared";
import { motionStill } from "./still.js";

/**
 * A box that takes a new height rather than jumping to it: `inner` is as tall
 * as what it holds, and `outer`, drawn round it, goes from the height it
 * showed to that one. Its foot stays where it is, so the controls on it do.
 */
export function useSmoothHeight(outer: RefObject<HTMLElement | null>, inner: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const box = outer.current;
    const held = inner.current;
    if (!box || !held || typeof ResizeObserver !== "function" || typeof box.animate !== "function") return undefined;
    let last = held.offsetHeight;
    let going: Animation | undefined;
    const edge = box.offsetHeight - box.clientHeight;
    const watch = new ResizeObserver(() => {
      const next = held.offsetHeight;
      if (next === last) return;
      const from = going?.playState === "running" ? box.offsetHeight : last + edge;
      last = next;
      going?.cancel();
      // Hidden, or shown again: nothing was there to grow from.
      if (motionStill() || next === 0 || from <= edge) return;
      going = box.animate([{ height: `${from}px`, overflow: "clip" }, { height: `${next + edge}px`, overflow: "clip" }], { duration: EASE.duration * 1000, easing: `cubic-bezier(${EASE.curve.join()})` });
    });
    watch.observe(held);
    return () => {
      watch.disconnect();
      going?.cancel();
    };
  }, [outer, inner]);
}
