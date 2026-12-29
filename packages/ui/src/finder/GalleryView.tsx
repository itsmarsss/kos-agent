import { useRef, type ReactElement, type ReactNode } from "react";

import { Skeleton, useLongPress } from "@kos/kit";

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
      {entries.map((entry) => (
        <Card key={entry.path} entry={entry} h={h} />
      ))}
    </ul>
  );
}

/** One card: pressed, chosen and long-pressed as a row is (the kit's Row), so a finger picks here as it does in the list. */
function Card({ entry, h }: { entry: DirEntry; h: RowHandlers }): ReactElement {
  const picked = h.choosing && h.chosen.has(entry.path);
  const open = !h.choosing && h.lead === entry.path;
  const editing = h.editing === entry.path;
  const name = `${entry.name}, ${metaBits(entry).join(", ")}`;
  // A finger's long press opens the card's menu, as a row's does; Select is in it.
  const downAt = useRef({ x: 0, y: 0 });
  const { by: pressedBy, onPointerDown: pressDown, ...longPress } = useLongPress(h.choosing ? undefined : () => h.hold(entry.path, downAt.current));
  return (
    <li
      className={`finder-card${picked ? " is-chosen" : open ? " is-open" : ""} ${stateClass(entry, h)}`}
      data-row-id={entry.path}
      draggable={!entry.reserved && !editing}
      onPointerDown={(e) => {
        downAt.current = { x: e.clientX, y: e.clientY };
        pressDown(e);
      }}
      {...longPress}
    >
      <button
        type="button"
        className="finder-card-main"
        data-row-main=""
        tabIndex={h.current === entry.path ? 0 : -1}
        aria-label={picked ? `${name}, chosen` : name}
        {...(open ? { "aria-current": "true" as const } : {})}
        onFocus={() => h.focus(entry.path)}
        // Cmd or Ctrl chooses rather than points, Shift chooses on from the last; while choosing, a finger's tap does.
        onClick={(e) => ((h.choosing && pressedBy.current === "touch") || e.metaKey || e.ctrlKey || e.shiftKey ? h.choose(entry.path, e.shiftKey) : h.press(entry.path))}
      >
        <span className="finder-card-art">
          {entry.kind === "dir" ? (
            <span className="files-thumb">
              <FileIcon name={entry.name} kind="dir" size={40} />
            </span>
          ) : (
            <Thumb path={entry.path} name={entry.name} edge={256} iconSize={36} version={entry.modifiedAt} />
          )}
          {picked && <span className="list-row-box finder-card-box" aria-hidden="true" />}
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
          <RenameField entry={entry} newName={h.newName} onDone={(to, byKey) => h.renamed(entry, to, byKey)} />
        </span>
      )}
    </li>
  );
}
