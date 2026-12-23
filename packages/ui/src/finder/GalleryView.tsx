import type { ReactElement, ReactNode } from "react";

import { Skeleton } from "@kos/kit";

import type { DirEntry } from "../api.js";
import { FileIcon } from "../FileIcon.js";
import { Thumb } from "../FileThumb.js";
import { EntryName, metaBits, RenameField, stateClass, type RowHandlers } from "./rows.js";

/**
 * The gallery: cards, because here files have pictures. Each thing as its
 * picture where it has one (a photo, a PDF's first page, a deck's first
 * slide), else its kind's mark, its name and a quiet line under it. A card
 * answers the list's keys as a row does: it is found by the same
 * `data-row-id`, its press by the same `data-row-main`.
 */
export function GalleryView({ entries, h, empty, reading = false }: { entries: DirEntry[]; h: RowHandlers; empty: ReactNode; /** Still being read: cards in its shape. */ reading?: boolean }): ReactElement {
  if (entries.length === 0 && reading) {
    return (
      <div className="finder-gallery" aria-busy="true" aria-label="Reading the folder">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="finder-card-skeleton" radius="var(--r-md)" />
        ))}
      </div>
    );
  }
  if (entries.length === 0) return <div className="finder-empty">{empty}</div>;
  return (
    <ul className="finder-gallery" aria-label="Files">
      {entries.map((entry) => {
        const held = h.sel.paths.includes(entry.path);
        const editing = h.editing === entry.path;
        const name = `${entry.name}, ${metaBits(entry).join(", ")}`;
        return (
          <li key={entry.path} className={`finder-card${held ? (h.choosing ? " is-chosen" : " is-open") : ""} ${stateClass(entry, h)}`} data-row-id={entry.path} draggable={!entry.reserved && !editing}>
            <button
              type="button"
              className="finder-card-main"
              data-row-main=""
              tabIndex={h.current === entry.path ? 0 : -1}
              aria-label={held && h.choosing ? `${name}, chosen` : name}
              {...(held && !h.choosing ? { "aria-current": "true" as const } : {})}
              onFocus={() => h.focus(entry.path)}
              onClick={(e) => (e.metaKey || e.ctrlKey || e.shiftKey ? h.choose(entry.path, e.shiftKey) : h.press(entry.path))}
            >
              <span className="finder-card-art">
                {entry.kind === "dir" ? (
                  <span className="files-thumb">
                    <FileIcon name={entry.name} kind="dir" size={40} />
                  </span>
                ) : (
                  <Thumb path={entry.path} name={entry.name} edge={256} iconSize={36} version={entry.modifiedAt} />
                )}
                {held && h.choosing && <span className="list-row-box finder-card-box" aria-hidden="true" />}
              </span>
              {!editing && (
                <span className="finder-card-words">
                  <EntryName entry={entry} />
                  <span className="finder-card-meta">{metaBits(entry).join(" · ")}</span>
                </span>
              )}
            </button>
            {editing && (
              <span className="finder-card-words">
                <RenameField entry={entry} onDone={(to) => h.renamed(entry, to)} />
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
