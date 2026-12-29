import { useEffect, useLayoutEffect, useState } from "react";
import { PANE_BESIDE_MIN, usePaneMode } from "@kos/kit";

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
/** The narrowest window the sidebar stands beside the page in (PHONE in touch.ts is under it). */
const COLUMN_MIN = 861;

/**
 * The bounds where the sidebar and the page share this much. The page is
 * never narrower than its layout was drawn for: what it has beside the
 * sidebar as it starts, in the narrowest window there is of that layout, one
 * with a list's pane beside the list or one without.
 */
export function sideSpec(room: number, paneBeside: boolean, rem: number): ColumnSpec {
  const fallback = FALLBACK_REM * rem;
  const least = paneBeside ? PANE_BESIDE_MIN : COLUMN_MIN;
  return { key: KEY, min: MIN_REM * rem, max: Math.max(fallback, Math.min(MAX_REM * rem, fallback + room - least)), fallback };
}

const measured = (): { room: number; rem: number } => ({ room: document.documentElement.clientWidth, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16 });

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
  const [{ room, rem }, setMeasured] = useState(measured);
  const spec = sideSpec(room, usePaneMode() === "beside", rem);
  // Kept as chosen in any window, and held to this one's bounds only as it is drawn.
  const [chosen, setChosen] = useState(() => readWidth({ ...spec, max: Infinity }));
  const [dragging, setDragging] = useState(false);
  const width = Math.min(spec.max, Math.max(spec.min, chosen));
  useEffect(() => {
    const sized = (): void => setMeasured(measured());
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
