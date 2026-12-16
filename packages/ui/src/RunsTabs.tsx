import type { ReactElement } from "react";

import { FilterBar, type SubPages } from "@kos/kit";

import { replaceHash } from "./navhistory.js";
import { hrefFor, type Route } from "./routes.js";

/**
 * History, Schedules and Builds: what KOS does on its own, three views of
 * it. Each keeps its own route; these are the sub-pages that lead each
 * one's filter row, so the three read as one page. A press takes the
 * entry's place: Back leaves Runs rather than walking its sub-pages.
 */
const PAGES: { route: Route; label: string }[] = [
  { route: { name: "history" }, label: "History" },
  { route: { name: "crons" }, label: "Schedules" },
  { route: { name: "builds" }, label: "Builds" },
];

export function runsPages(current: Route["name"]): SubPages {
  return { label: "Runs", current, pages: PAGES.map((p) => ({ id: p.route.name, label: p.label, href: hrefFor(p.route) })), onGo: replaceHash };
}

/** The sub-pages alone, for a page with no filters of its own (Builds). */
export function RunsTabs({ current }: { current: Route["name"] }): ReactElement {
  return <FilterBar pages={runsPages(current)} />;
}
