import { useEffect, type ReactElement, type ReactNode } from "react";

import { showChosen, useEdgeFade } from "@kos/kit";

import { replaceHash } from "./navhistory.js";

export interface PageTab {
  id: string;
  label: ReactNode;
  /** A link for a tab that is a page of its own (Runs); none for a tab within the page (Memory). */
  href?: string;
}

/**
 * A page's tabs, under its head: links when each tab is a route of its own,
 * an ARIA tablist when they switch what one page shows. Either way the
 * same row, so Memory's tabs and Runs' are one control.
 */
export function PageTabs({
  tabs,
  current,
  label,
  onChoose,
  controls,
}: {
  tabs: readonly PageTab[];
  current: string;
  label: string;
  /** For a tablist: the tab chosen. Absent for links. */
  onChoose?: (id: string) => void;
  /** The id of the panel a tablist's tabs show. */
  controls?: string;
}): ReactElement {
  // A row that runs out of room scrolls sideways, and fades at the edge with more past it.
  const navRef = useEdgeFade<HTMLElement>();
  const listRef = useEdgeFade<HTMLDivElement>();
  useEffect(() => {
    showChosen(navRef.current ?? listRef.current, '[aria-current="page"], [aria-selected="true"]');
  }, [current, navRef, listRef]);
  if (!onChoose) {
    return (
      <nav className="page-tabs" data-heads="" aria-label={label} ref={navRef}>
        {tabs.map((t) => (
          <a
            key={t.id}
            href={t.href}
            className="page-tab"
            aria-current={t.id === current ? "page" : undefined}
            onClick={(e) => {
              // A tab is another view of the same page, not a place to go back to: it takes this entry's place. A new tab or window is the browser's.
              if (!t.href || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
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
  const at = Math.max(0, tabs.findIndex((t) => t.id === current));
  return (
    <div
      className="page-tabs"
      data-heads=""
      role="tablist"
      aria-label={label}
      ref={listRef}
      onKeyDown={(e) => {
        // The arrows move between tabs, Home and End to the ends; Tab goes on to what the tab shows.
        const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
        if (to === null) return;
        e.preventDefault();
        const next = tabs[(to + tabs.length) % tabs.length]!;
        onChoose(next.id);
        e.currentTarget.querySelector<HTMLElement>(`[data-tab="${next.id}"]`)?.focus();
      }}
    >
      {tabs.map((t) => (
        <button
          key={t.id}
          id={tabId(label, t.id)}
          data-tab={t.id}
          type="button"
          role="tab"
          className="page-tab"
          aria-selected={t.id === current}
          aria-controls={controls}
          tabIndex={t.id === current ? 0 : -1}
          onClick={() => onChoose(t.id)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** A tablist tab's element id, for its panel's aria-labelledby. */
export const tabId = (label: string, id: string): string => `${label.toLowerCase()}-tab-${id}`;
