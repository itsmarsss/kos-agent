import { useEffect, useRef } from "react";

import { useBackCloses } from "./backcloses.js";
import { hashParam, withParams } from "./hashparams.js";
import { closeTo, onFreeLayer, onPage, replaceHash } from "./navhistory.js";

export interface PaneAddress {
  /** The list's own address, with nothing open. */
  list: string;
  /** The parameter that names what is open (`?open=`, `?run=`). */
  param: string;
  /** What the address is to name: the row open, or null for none, or one with no address of its own. */
  named: string | null;
  /** Whether anything is open, named or not. */
  open: boolean;
  /** Whether the pane is drawn, and whether that is beside the list rather than over it. */
  drawn: boolean;
  beside: boolean;
  /** Whether the address is the list's, and not a page's drawn over it (New blob): that one is left alone. */
  here?: boolean;
  /** A link, Back or Forward named this one. */
  onNamed: (id: string) => void;
  /** Back, Forward or a link landed on the plain list, off the one it named. */
  onLeft: (was: string) => void;
  close: () => void;
}

/**
 * A list's open row in its address, so it can be sent, reloaded and come
 * back to. The page's state alone says what is open: the address follows it,
 * and is read only when something else moved it (a link, Back, Forward).
 * Read after the page's own writes as well, a press in the same moment as a
 * write left each putting the other's last word back, without end.
 *
 * Over the list (a sheet, a page) the pane is an entry of its own over the
 * list's, and only that entry names the row: the list's says the plain list,
 * so Back, the page's back and Escape land there and nothing opens it again.
 * Left by a link (its chat), the entry stays, so Back comes back to the row.
 */
export function usePaneAddress({ list, param, named, open, drawn, beside, here = true, onNamed, onLeft, close }: PaneAddress): void {
  const latest = useRef({ list, param, beside, onNamed, onLeft });
  latest.current = { list, param, beside, onNamed, onLeft };
  /** What the address last named, and whether this page is what is moving it. */
  const at = useRef(hashParam(window.location.hash, param));
  const writing = useRef(false);
  const write = useRef((href: string): void => {
    onPage(() => {
      writing.current = true;
      replaceHash(href);
      writing.current = false;
    });
  }).current;

  useEffect(() => {
    const read = (): void => {
      const { hash } = window.location;
      const now = latest.current;
      const was = at.current;
      at.current = hashParam(hash, now.param);
      if (writing.current || at.current === was || hash.split("?")[0] !== now.list) return;
      if (at.current !== undefined) now.onNamed(at.current);
      else if (was !== undefined && now.beside) now.onLeft(was);
    };
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const layered = here && drawn && !beside;
  // A link came in on the list's entry: put back to the plain list before the row's own entry is pushed.
  useEffect(() => {
    if (layered) write(list);
  }, [layered, list, write]);
  useBackCloses(layered, close, { keep: true, stays: drawn });
  useEffect(() => {
    if (!here) return;
    // Shut beside the list on the row's kept entry (the window widened while it was over it): back onto the list's own, even where the address is the list's already (a row with no address of its own).
    if (!open && onFreeLayer()) closeTo(list);
    else write(named === null ? list : withParams(list, { [param]: named }));
  }, [here, list, param, named, open, layered, write]);
}
