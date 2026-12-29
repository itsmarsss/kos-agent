import { useEffect, useRef } from "react";

import { adoptLayer, atRest, dropLayer, layerLeft, leaveLayer, onEntry, position, pushLayer, releaseLayer } from "./navhistory.js";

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
 *
 * `keep`: the overlay has an address of its own (a run's page, `?run=`), so
 * left by a link while open (its chat), Back comes back to it: its entry is
 * kept, and the page opening it again from that address takes the entry up.
 * `stays`: with `keep`, it is still shown when it stops being an overlay (the
 * window widened, and the pane is beside the list now): its entry, address
 * and all, stays where it is rather than being stepped back off.
 *
 * `hangs`: a menu or a question, which leaves the page's head in sight: its
 * Back goes on saying where it goes.
 *
 * Returns what an overlay of choices calls as one is made, before it acts
 * (`leaveLayer`).
 */
export function useBackCloses(open: boolean, close: () => void, { keep = false, stays = false, hangs = false }: { keep?: boolean; stays?: boolean; hangs?: boolean } = {}): () => void {
  const latest = useRef(close);
  latest.current = close;
  /** Still shown as it stops being over the page (a window widened past a phone's): its entry is the page's now, not stepped back off. */
  const staying = useRef(stays);
  staying.current = stays;
  /** The overlay's entry, and whether its effect has let go of it this instant (React's dev mode mounts twice). */
  const entry = useRef<{ at: number; letting: boolean } | null>(null);
  useEffect(() => {
    if (!open) return;
    let stop = (): void => undefined;
    const settled = atRest(() => {
      const held = entry.current;
      if (held?.letting) held.letting = false;
      else entry.current = { at: (keep ? adoptLayer() : null) ?? pushLayer(hangs), letting: false };
      const at = entry.current!.at;
      stop = onEntry(() => {
        if (!layerLeft(at)) return;
        entry.current = null;
        // Its entry stays behind it: Forward comes back to it, and the overlay opening again there takes it up.
        releaseLayer(at);
        latest.current();
      });
    });
    return () => {
      settled();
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
        if (keep && (position() > mine.at || staying.current)) releaseLayer(mine.at);
        else dropLayer(mine.at);
      }, 0);
    };
  }, [open, keep, hangs]);
  return () => {
    if (entry.current) leaveLayer(entry.current.at);
  };
}
