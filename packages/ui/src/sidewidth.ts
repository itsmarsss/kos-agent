import { useEffect, useLayoutEffect, useState } from "react";
import { PANE_BESIDE_MIN } from "@kos/kit";

import { type ColumnSpec, readWidth, saveWidth } from "./columnwidth.js";

/**
 * How wide the sidebar is: as the owner dragged it, kept in this browser.
 *
 * The stylesheet has the width it starts at (`--side-w`, styles.css) and the
 * rail's; this sets `--side-wide` over the first. Bounds are in rem, as the
 * sidebar's words are, so larger text moves them too.
 */
const KEY = "kos.sidebar.w";
/** The longest entry whole: KOS's browser, its live dot at the row's end. */
const MIN_REM = 11.25;
const FALLBACK_REM = 11.5;
const MAX_REM = 22;
/** Where the sidebar first stands beside the page (PHONE in touch.ts is under it), and where a list's pane first stands beside the list. */
const BANDS = [861, PANE_BESIDE_MIN] as const;

/**
 * The bounds in a window this wide. The page is never narrower than it is at
 * its band's narrowest window with the sidebar as it starts: that is the
 * least its layout there was drawn for.
 */
export function sideSpec(window: number, rem: number): ColumnSpec {
  const fallback = FALLBACK_REM * rem;
  const band = Math.max(...BANDS.filter((from) => window >= from), 0) || window;
  return { key: KEY, min: MIN_REM * rem, max: Math.max(fallback, Math.min(MAX_REM * rem, fallback + window - band)), fallback };
}

const specNow = (): ColumnSpec => sideSpec(window.innerWidth, parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);

export interface SideWidth {
  spec: ColumnSpec;
  /** As drawn: what the owner chose, as far as this window lets it. */
  width: number;
  /** Every move of a drag: the column follows the pointer, nothing eased. */
  drag: (width: number) => void;
  /** A drag, key or reset settled. */
  settle: (width: number) => void;
  /** Mid-drag, but folded: that eases, as the button's fold does. */
  ease: () => void;
}

export function useSideWidth(): SideWidth {
  const [spec, setSpec] = useState(specNow);
  // Kept as chosen in any window, and held to this one's bounds only as it is drawn.
  const [chosen, setChosen] = useState(() => readWidth({ ...spec, max: Infinity }));
  const [dragging, setDragging] = useState(false);
  const width = Math.min(spec.max, Math.max(spec.min, chosen));
  useEffect(() => {
    const sized = (): void => setSpec(specNow());
    window.addEventListener("resize", sized);
    return () => window.removeEventListener("resize", sized);
  }, []);
  // On the document, for the page's own frame and the toasts too; before the paint, so a reload draws it at once.
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--side-wide", `${width}px`);
    document.documentElement.toggleAttribute("data-sidebar-dragged", dragging);
  }, [width, dragging]);
  return {
    spec,
    width,
    drag: (w) => {
      setDragging(true);
      setChosen(w);
    },
    settle: (w) => {
      setDragging(false);
      setChosen(w);
      saveWidth(spec, w);
    },
    ease: () => setDragging(false),
  };
}
