import { createContext } from "react";

/** The least a page has, in px, with its pane beside its list: the list keeps 468 of it. */
export const PANE_ROOM = 916;

/**
 * Whether the page has that room, said by a shell that shares the window with
 * it (the dashboard's sidebar, as wide as the owner made it). Null, and the
 * window's width says it (`usePaneMode`).
 */
export const PaneRoom = createContext<boolean | null>(null);
