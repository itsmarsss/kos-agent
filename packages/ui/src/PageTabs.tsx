import { useEffect, type ReactElement } from "react";

import { FilterBar, showChosen, useEdgeFade, useSheetMode } from "@kos/kit";

import { replaceHash } from "./navhistory.js";

export interface PageTab {
  id: string;
  label: string;
  href: string;
}

/**
 * A page's tabs under its head, each a route of its own: links in a row, the
 * open one underlined. On a phone they are the kit's one segmented row, as
 * every page's sub-pages there are.
 */
export function PageTabs({ tabs, current, label }: { tabs: readonly PageTab[]; current: string; label: string }): ReactElement {
  // A row that runs out of room scrolls sideways, and fades at the edge with more past it.
  const nav = useEdgeFade<HTMLElement>();
  const phone = useSheetMode();
  useEffect(() => showChosen(nav.current, '[aria-current="page"]'), [current, nav]);
  // A tab is another view of the same page, not a place to go back to: it takes this entry's place.
  if (phone) return <FilterBar pages={{ label, current, pages: tabs, onGo: replaceHash }} />;
  return (
    <nav className="page-tabs" data-heads="" aria-label={label} ref={nav}>
      {tabs.map((t) => (
        <a
          key={t.id}
          href={t.href}
          className="page-tab"
          aria-current={t.id === current ? "page" : undefined}
          onClick={(e) => {
            // A new tab or window is the browser's.
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            replaceHash(t.href);
          }}
        >
          {t.label}
        </a>
      ))}
    </nav>
  );
}
