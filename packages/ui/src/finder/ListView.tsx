import type { ReactElement, ReactNode } from "react";

import { RowFold, RowGroup, Skeleton } from "@kos/kit";

import type { DirEntry } from "../api.js";
import { FILES_LAYOUT, useColumns, type ColumnLayout } from "./columns.js";
import { sortBy, type Sort, type SortKey } from "./model.js";
import { EntryRow, sizeWords, type RowHandlers } from "./rows.js";

/**
 * The list: the kit's rows, compact (34 px), under a head that sorts by any
 * column; the columns after Name are a row's cells at its trail, resized by
 * the dividers in the head (columns.tsx). A folder opens in place by the
 * chevron at its row's end, what it holds folded under it (the kit's
 * RowFold), set in a step a level.
 *
 * `shape` is how much room it has: `columns` at a desk; `compact` in a
 * narrow panel (one column, no head, each name whole over up to two lines,
 * size and date quiet at the right where there is room); `phone` on a
 * phone's Files page (the kit's two-line row, the facts under the name).
 */

export type ListShape = "columns" | "compact" | "phone";

export interface ListRow {
  entry: DirEntry;
  /** What an open folder holds, folded under it; undefined while it is shut or not a folder. */
  children?: ListRow[];
  /** An open folder still being read. */
  reading?: boolean;
  /** A search's or Recents' row: the folder it is in; by name, its path from the root the tooltip. */
  where?: { name: string; path: string };
  /** A contents search's line that matched. */
  match?: string;
}

const LABELS: Record<SortKey, string> = { name: "Name", modified: "Modified", size: "Size", kind: "Kind" };

/** The rows drawn while a folder is read: a few names of a few lengths, as a folder has. */
const READING_WIDTHS = ["42%", "30%", "55%", "36%", "48%", "26%"];

/** A folder's fold, named by its path. */
export const foldId = (path: string): string => `finder-fold-${encodeURIComponent(path)}`;

export interface ListViewProps {
  rows: ListRow[];
  sort: Sort;
  onSort: (sort: Sort) => void;
  /** Folders open in place: absent in a search, Recents and on a phone, where a folder is gone into. */
  onToggle?: (path: string) => void;
  h: RowHandlers;
  empty: ReactNode;
  /** The folder is still being read: rows in its shape, not words. */
  reading?: boolean;
  /** Its columns and where their widths are kept: one place a Finder is drawn's apart from another's. */
  layout?: ColumnLayout;
  shape?: ListShape;
  label?: string;
}

export function ListView({ rows, sort, onSort, onToggle, h, empty, reading = false, layout = FILES_LAYOUT, shape = "columns", label = "Files" }: ListViewProps): ReactElement {
  const cols = useColumns(layout);
  const wide = shape === "columns";
  const cells = wide ? cols.shown : [];
  const keys: SortKey[] = ["name", ...(cells as SortKey[])];
  const draw = (list: ListRow[]): ReactNode =>
    list.map(({ entry, children, reading: read, where, match }) => {
      const folds = entry.kind === "dir" && onToggle !== undefined && where === undefined;
      const open = children !== undefined || read === true;
      return [
        <EntryRow
          key={entry.path}
          entry={entry}
          h={h}
          size={shape === "phone" ? "two" : "compact"}
          cells={cells}
          wrap={shape === "compact"}
          {...(shape === "phone" ? { meta: match ? [match] : where ? [where.name, sizeWords(entry)] : [sizeWords(entry)] } : {})}
          {...(shape !== "phone" && (match || where) ? { note: match ? { words: match } : { words: where!.name, title: where!.path } } : {})}
          {...(folds ? { fold: { open, controls: foldId(entry.path), label: open ? `Close ${entry.name}` : `Open ${entry.name} here`, onToggle } } : {})}
        />,
        folds && open && (
          <RowFold key={`${entry.path}/`} id={foldId(entry.path)} label={entry.name} {...(read ? { reading: 3 } : {})}>
            {children && children.length === 0 ? (
              <li className="finder-fold-empty">Empty</li>
            ) : (
              draw(children ?? [])
            )}
          </RowFold>
        ),
      ];
    });
  return (
    <div className={`finder-list finder-list--${shape}${onToggle ? " finder-list--tree" : ""}`} style={wide ? cols.style : undefined}>
      {wide && (
        // A table of one row, the heads: the rows under it are a list, so the heads have a table of their own to belong to.
        <div className="finder-list-head" role="table" aria-label={`${label}, columns`} ref={cols.headRef}>
          <div className="finder-list-head-row" role="row">
          {keys.map((key) => (
            <div key={key} role="columnheader" aria-label={LABELS[key]} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : "none"} data-head={key} className={`finder-col finder-col--${key}`}>
              {cols.divider(key)}
              <button type="button" className="finder-col-label" data-col={key} onClick={() => onSort(sortBy(sort, key))}>
                {LABELS[key]}
                {sort.key === key && <span className={`finder-sort${sort.desc ? " is-desc" : ""}`} aria-hidden="true" />}
              </button>
            </div>
          ))}
          </div>
        </div>
      )}
      {rows.length === 0 ? (
        reading ? (
          <div className="finder-reading" aria-busy="true" aria-label="Reading the folder">
            {READING_WIDTHS.map((w, i) => (
              <Skeleton key={i} width={w} height={12} />
            ))}
          </div>
        ) : (
          <div className="finder-empty">{empty}</div>
        )
      ) : (
        <RowGroup label={label}>{draw(rows)}</RowGroup>
      )}
    </div>
  );
}
