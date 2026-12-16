import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";

import { ChevronRight, Skeleton } from "@kos/kit";

import type { DirEntry } from "../api.js";
import { FileIcon } from "../FileIcon.js";
import { clampWidth, Divider, readStripWidths, saveStripWidths, STRIP_MAX, STRIP_MIN, STRIP_WIDTH, withStripWidth, type ColumnSpec } from "./columns.js";
import { FilePeek } from "./FilePeek.js";
import { measure } from "./names.js";
import { EntryName, rowProps, stateClass, type RowHandlers } from "./rows.js";

/**
 * Columns: the path as panes side by side, each folder's contents beside the
 * folder chosen in it, and the chosen file previewed at the end (FilePeek).
 * A column still being read is rows in its shape. Each column is as wide
 * as its divider, on its right edge, was dragged: kept per depth.
 */

/** A column's rows while its folder is read: a few names of a few lengths. */
const READING = ["62%", "48%", "74%", "40%", "56%"];

export interface Column {
  path: string;
  entries: DirEntry[] | undefined;
  error?: string;
  /** What is chosen in it: the next column's folder, or the file shown at the end. */
  chosen: string | null;
}

export function ColumnsView({ columns, preview, rootName, h, actions, paused = false }: { columns: Column[]; preview: DirEntry | null; rootName: string; h: RowHandlers; actions?: ReactElement; paused?: boolean }): ReactElement {
  const strip = useRef<HTMLDivElement>(null);
  const panes = useRef(new Map<number, HTMLDivElement>());
  const [widths, setWidths] = useState<number[]>(readStripWidths);
  /** Set once the owner sized a pane: only then are the widths written back. */
  const sized = useRef(false);
  const resize = useCallback((depth: number, width: number): void => {
    sized.current = true;
    setWidths((now) => withStripWidth(now, depth, width));
  }, []);
  useEffect(() => {
    if (sized.current) saveStripWidths(widths);
  }, [widths]);
  /** As wide as the longest name in the pane, with its icon, chevron and padding. */
  const fit = (depth: number, col: Column, spec: ColumnSpec): void => {
    const pane = panes.current.get(depth);
    const name = pane?.querySelector<HTMLElement>(".finder-crow .finder-name");
    if (!pane || !name || !col.entries?.length) return;
    const font = getComputedStyle(name).font;
    const widest = Math.max(...col.entries.map((e) => measure(e.name, font) ?? 0));
    if (!widest) return;
    resize(depth, clampWidth(Math.ceil(widest + pane.offsetWidth - name.clientWidth) + 2, spec, STRIP_MAX));
  };
  // A new column opening at the right is brought into view.
  useEffect(() => {
    const el = strip.current;
    el?.scrollTo?.({ left: el.scrollWidth, behavior: "smooth" });
  }, [columns.length, preview?.path]);
  return (
    <div className="finder-columns" ref={strip}>
      {columns.map((col, depth) => {
        const name = col.path === "." ? rootName : (col.path.split("/").pop() ?? col.path);
        const width = widths[depth] ?? STRIP_WIDTH;
        const spec: ColumnSpec = { key: `pane-${depth}`, label: `the ${name} column`, width: STRIP_WIDTH, min: STRIP_MIN, rank: 0 };
        return (
          <div key={col.path} className="finder-pane">
            <div
              ref={(el) => void (el ? panes.current.set(depth, el) : panes.current.delete(depth))}
              className={`finder-column${h.over === col.path ? " is-drop" : ""}`}
              style={{ width }}
              role="listbox"
              aria-label={name}
              aria-multiselectable="true"
              {...h.drop(col.path)}
            >
              {col.error && <p className="finder-empty">{col.error}</p>}
              {!col.entries && !col.error && (
                <div className="finder-reading" aria-busy="true" aria-label="Reading the folder">
                  {READING.map((w, i) => (
                    <Skeleton key={i} width={w} height={12} />
                  ))}
                </div>
              )}
              {col.entries?.length === 0 && <p className="finder-empty">Empty</p>}
              {col.entries?.map((entry) => (
                <div
                  key={entry.path}
                  role="option"
                  className={`finder-crow${stateClass(entry, h)}${col.chosen === entry.path ? " is-chosen" : ""}`}
                  {...rowProps(entry, h)}
                  {...h.drag(entry)}
                  {...(entry.kind === "dir" ? h.drop(entry.path) : {})}
                >
                  <FileIcon name={entry.name} kind={entry.kind} size={16} />
                  <EntryName entry={entry} h={h} />
                  {entry.kind === "dir" && <ChevronRight size={11} title="" />}
                </div>
              ))}
            </div>
            <Divider
              spec={spec}
              width={width}
              max={STRIP_MAX}
              side="right"
              onPreview={(w) => panes.current.get(depth)?.style.setProperty("width", `${w}px`)}
              onResize={(w) => resize(depth, w)}
              onFit={() => fit(depth, col, spec)}
            />
          </div>
        );
      })}
      {preview && (
        <div className="finder-column finder-column--preview">
          <FilePeek key={preview.path} entry={preview} rootName={rootName} paused={paused} {...(actions ? { actions } : {})} />
        </div>
      )}
    </div>
  );
}
