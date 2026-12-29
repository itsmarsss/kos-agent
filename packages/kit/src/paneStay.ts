import { createContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { springCurve } from "./springCurve.js";
import { motionStill } from "./still.js";

/** What a pane is told by what holds it: DetailPane.tsx draws it so. */
export interface PaneStay {
  /** Shut, and on its way out as a sheet. */
  leaving: boolean;
  /** Whether a pane stood here already: the next one, in its place, does not come in from the side again. */
  stood: RefObject<boolean>;
}

export const PaneStayContext = createContext<PaneStay | null>(null);

/**
 * The last pane kept where it was shut as a sheet (`over`), for as long as
 * the spring takes it back out past the window's side. Derived as it
 * renders, so there is no frame without it.
 */
export function usePaneStay(open: boolean, over: boolean, pane: ReactNode): PaneStay & { pane: ReactNode } {
  const last = useRef<{ pane: ReactNode; over: boolean }>({ pane: null, over: false });
  const stood = useRef(false);
  const [was, setWas] = useState(open);
  const [held, setHeld] = useState(false);
  if (open) last.current = { pane, over };
  if (was !== open) {
    setWas(open);
    setHeld(!open && last.current.over && !motionStill());
  }
  useEffect(() => {
    stood.current = open;
  }, [open]);
  useEffect(() => {
    if (!held) return;
    const timer = setTimeout(() => setHeld(false), springCurve().ms + 50);
    return () => clearTimeout(timer);
  }, [held]);
  const leaving = held && !open;
  return { leaving, stood, pane: open ? pane : leaving ? last.current.pane : null };
}
