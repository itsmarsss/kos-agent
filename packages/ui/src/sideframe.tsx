import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactElement, type ReactNode } from "react";
import { PANE_ROOM, PaneRoom } from "@kos/kit";

import { type Column, type ColumnSpec, useColumn } from "./columnwidth.js";

/**
 * How the window is shared between the sidebar and the page: how wide the
 * sidebar is, or that it is folded to its rail, and whether what is left has
 * room for a list's pane beside the list. A component of its own, so a drag
 * draws the sidebar again and not the page.
 *
 * The stylesheet has the width it starts at (`--side-w`, styles.css), in rem
 * so it follows the text's size, and the rail's; `--side-wide` is set over
 * the first once the owner has dragged it.
 */

/** The longest entry whole: KOS's browser, its live dot at the row's end. */
const MIN_REM = 11.25;
const FALLBACK_REM = 11.5;
const MAX_REM = 22;
/** Everywhere the sidebar is a column it can be dragged at least this wide. */
const REACH_REM = 17;
/** The rail's --side-w. */
const RAIL_REM = 3.4;
/** What the page keeps past that reach, in px: what it has in the narrowest window with the sidebar as it starts. */
const PAGE_LEAST = 677;

/** The sidebar's bounds where it and the page share `room` px. */
export function sideSpec(room: number, rem: number): ColumnSpec {
  return { key: "kos.sidebar.w", min: MIN_REM * rem, max: Math.max(REACH_REM * rem, Math.min(MAX_REM * rem, room - PAGE_LEAST)), fallback: FALLBACK_REM * rem };
}

const measured = (): { room: number; rem: number } => ({ room: document.documentElement.clientWidth, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16 });

/** The window's room and the text's size, read again as either changes. */
function useMeasured(): { room: number; rem: number } {
  const [now, setNow] = useState(measured);
  useEffect(() => {
    const read = (): void => setNow(measured());
    window.addEventListener("resize", read);
    const density = new MutationObserver(read);
    density.observe(document.documentElement, { attributeFilter: ["data-density"] });
    return () => {
      window.removeEventListener("resize", read);
      density.disconnect();
    };
  }, []);
  return now;
}

export interface Side {
  spec: ColumnSpec;
  column: Column;
  railed: boolean;
  setRailed: (railed: boolean) => void;
}

const SideContext = createContext<Side | null>(null);

export function useSide(): Side {
  const side = useContext(SideContext);
  if (!side) throw new Error("The sidebar is drawn in a SideFrame");
  return side;
}

const KEY = "kos.sidebar";

/**
 * Both on the document, for the page's own frame and the toasts too, and
 * before the paint, so a reload draws them at once. Drawn before the page:
 * its effects run first, and nothing there has measured the page (which
 * would start the ease from the width it has by default).
 */
function OnDocument({ column: { width, own, follows }, railed }: { column: Column; railed: boolean }): null {
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (own) root.style.setProperty("--side-wide", `${width}px`);
    else root.style.removeProperty("--side-wide");
    root.toggleAttribute("data-sidebar-dragged", follows);
  }, [own, width, follows]);
  useLayoutEffect(() => {
    if (railed) document.documentElement.dataset["sidebar"] = "rail";
    else delete document.documentElement.dataset["sidebar"];
    try {
      localStorage.setItem(KEY, railed ? "rail" : "wide");
    } catch {
      // Remembered for this visit only.
    }
  }, [railed]);
  return null;
}

export function SideFrame({ children }: { children: ReactNode }): ReactElement {
  const { room, rem } = useMeasured();
  const spec = sideSpec(room, rem);
  const column = useColumn(spec);
  const [railed, setRailed] = useState(() => {
    try {
      return localStorage.getItem(KEY) === "rail";
    } catch {
      return false;
    }
  });
  // The pane beside the list or over it: decided as a drag ends, so it does not come and go under the pointer.
  const fits = room - (railed ? RAIL_REM * rem : column.width) >= PANE_ROOM;
  const [beside, setBeside] = useState(fits);
  if (!column.held && beside !== fits) setBeside(fits);

  return (
    <SideContext.Provider value={{ spec, column, railed, setRailed }}>
      <OnDocument column={column} railed={railed} />
      {/* Not laid out (a test's page): the window says it. */}
      <PaneRoom.Provider value={room === 0 ? null : beside}>{children}</PaneRoom.Provider>
    </SideContext.Provider>
  );
}
