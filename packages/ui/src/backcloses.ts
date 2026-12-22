import { useEffect, useRef } from "react";

import { dropLayer, layerLeft, onArrive, pushLayer } from "./navhistory.js";

/**
 * Back shuts this overlay rather than leaving the page under it: an artifact
 * open in place of a chat's thread, Quick Look, a picture full size. While
 * `open`, the overlay has an entry of its own over the page's; Back (the
 * button, Cmd+[, a mouse's side button) steps off it and `close` runs. Shut by
 * its own close, the overlay takes its entry back with it, so the next Back
 * leaves the page as it would have.
 *
 * Only for what covers the page and holds the keys while it is up: a sheet,
 * a drawer, the menu drawer, a question over a sheet. A dropdown, a filter
 * or a tab is not a place to go back to.
 */
export function useBackCloses(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  /** The overlay's entry, and whether its effect has let go of it this instant (React's dev mode mounts twice). */
  const entry = useRef<{ at: number; letting: boolean } | null>(null);
  useEffect(() => {
    if (!open) return;
    const held = entry.current;
    if (held?.letting) held.letting = false;
    else entry.current = { at: pushLayer(), letting: false };
    const at = entry.current!.at;
    const stop = onArrive(() => {
      if (!layerLeft(at)) return;
      entry.current = null;
      latest.current();
    });
    return () => {
      stop();
      const mine = entry.current;
      if (!mine) return;
      mine.letting = true;
      /*
       * Let go a task later: a remount at once (dev mode) takes the same
       * entry back, and a link that shut it (Open in Files) has made its
       * entry by then, so its own is not stepped back over.
       */
      setTimeout(() => {
        if (entry.current !== mine || !mine.letting) return;
        entry.current = null;
        dropLayer(mine.at);
      }, 0);
    };
  }, [open]);
}
