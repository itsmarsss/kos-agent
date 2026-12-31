import { useEffect, useRef, type ReactElement, type ReactNode, type RefObject } from "react";

import { Row, Tooltip, When, type RowFoldControl, type RowSize, type RowTone } from "@kos/kit";
import { bytesWords, timeWords } from "@kos/shared";

import type { DirEntry } from "../api.js";
import { classify, FileIcon } from "../FileIcon.js";
import { dateWords, kindOf } from "./model.js";
import { FitName } from "./names.js";

/** What a row of KOS's own (kos.sqlite, profile.json) says when pointed at. */
export const RESERVED_TIP = "KOS keeps its own records here, so it can't be renamed, moved or trashed.";

/**
 * What every view of a folder shares: the kit's Row for one file or folder
 * (docs/components.md, Lists), what it says of the selection, and the name
 * that turns into a field to rename in place. What the pointer does besides
 * a press (a double press, the other button, a drag, a drop) the Finder
 * hears on the view itself, and finds the row by its `data-row-id`.
 */

export interface RowHandlers {
  /** The one row pointed at, which the pane follows and the keys go on from. */
  lead: string | null;
  /** The rows chosen for a verb (the kit's useChoice): always among those shown. */
  chosen: ReadonlySet<string>;
  /** Rows are being chosen for a verb: they show their boxes, and a finger's tap chooses. */
  choosing: boolean;
  /** The one row in the tab order: where the keys are. */
  current: string | null;
  /** The row being renamed in place. */
  editing: string | null;
  /** What is typed as its new name so far, for a row drawn anew under it, as when the window crosses a phone's width. */
  newName: RefObject<string | null>;
  /** The folder something is being dragged over. */
  over: string | null;
  /** What this page is dragging, drawn faded where it was. */
  dragged: ReadonlySet<string>;
  focus: (path: string) => void;
  /** A finger's long press on the row: its menu, where the finger is. */
  hold: (path: string, at: { x: number; y: number }) => void;
  /** A plain press on the row. */
  press: (path: string) => void;
  /** A press on the row's lead, Cmd or Shift with a press, a long press. */
  choose: (path: string, extend: boolean) => void;
  /** The new name, or null to leave it as it was; `byKey` when Return or Escape ended it, so the row takes the focus back, not when a press elsewhere did. */
  renamed: (entry: DirEntry, name: string | null, byKey: boolean) => void;
}

/** The tint a kind's mark sits on where a row has a tile: folders in the accent, sheets in ok, the rest quiet. */
export function toneOf(entry: Pick<DirEntry, "name" | "kind">): RowTone {
  const cls = classify(entry.name, entry.kind);
  return cls === "dir" ? "accent" : cls === "sheet" ? "ok" : "muted";
}

/** A row's or card's state as classes: a drop's target, being dragged, KOS's own. */
export const stateClass = (entry: DirEntry, h: RowHandlers): string =>
  [h.over === entry.path && "is-drop", h.dragged.has(entry.path) && "is-dragged", entry.reserved && "is-reserved"].filter(Boolean).join(" ");

/** A file's size, or that it is a folder. */
export const sizeWords = (entry: Pick<DirEntry, "kind" | "size">): string => (entry.kind === "file" ? bytesWords(entry.size) : "Folder");

/** A card's quiet line: how long ago it changed, then its size. */
export function metaBits(entry: DirEntry): string[] {
  return [entry.modifiedAt ? timeWords(entry.modifiedAt) : "", sizeWords(entry)].filter(Boolean);
}

/** A column's words for a row. */
export function cellWords(key: string, entry: DirEntry): string {
  return key === "modified" ? dateWords(entry.modifiedAt) : key === "size" ? (entry.kind === "file" ? bytesWords(entry.size) : "") : kindOf(entry);
}

export interface EntryRowProps {
  entry: DirEntry;
  h: RowHandlers;
  size: RowSize;
  /** The columns after Name, by key, in order: each a cell at the row's trail. */
  cells?: readonly string[];
  /** The faint line under the name, in a phone's row of two lines, whose time ends its first. */
  meta?: readonly ReactNode[];
  /** Beside the name: the folder a search's row is in, or the line that matched. */
  note?: { words: string; title?: string };
  fold?: RowFoldControl;
  /** The name whole over up to two lines, not cut in the middle: a narrow list with no columns. */
  wrap?: boolean;
  /** At the row's end where it has no cells: a column's mark that a folder leads on. */
  trail?: ReactNode;
  className?: string;
}

/** One file or folder as the kit's Row. */
export function EntryRow({ entry, h, size, cells = [], meta, note, fold, wrap = false, trail, className }: EntryRowProps): ReactElement {
  const editing = h.editing === entry.path;
  const facts = cells.length ? cells.map((key) => cellWords(key, entry)) : size === "two" ? [sizeWords(entry)] : metaBits(entry);
  return (
    <Row
      id={entry.path}
      size={size}
      label={[entry.name, ...facts].filter(Boolean).join(", ")}
      lead={<FileIcon name={entry.name} kind={entry.kind} size={size === "compact" ? 16 : 18} />}
      tone={toneOf(entry)}
      title={
        <>
          <EntryName entry={entry} wrap={wrap} />
          {note && (
            <span className="finder-where" title={note.title}>
              {note.words}
            </span>
          )}
        </>
      }
      {...(meta ? { meta } : {})}
      {...(size === "two" && entry.modifiedAt ? { time: <When at={entry.modifiedAt} /> } : {})}
      {...(cells.length
        ? {
            status: (
              <span className="finder-cells">
                {cells.map((key) => (
                  <span key={key} className={`finder-cell finder-cell--${key}`} data-col={key}>
                    {cellWords(key, entry)}
                  </span>
                ))}
              </span>
            ),
          }
        : trail !== undefined
          ? { status: trail }
          : {})}
      open={!h.choosing && h.lead === entry.path}
      chosen={h.choosing && h.chosen.has(entry.path)}
      choosing={h.choosing}
      current={h.current === entry.path}
      onFocus={h.focus}
      onOpen={h.press}
      // KOS's own files are pointed at and looked at, never ticked: their mark is no box.
      {...(entry.reserved ? {} : { onChoose: h.choose })}
      onHold={h.hold}
      draggable={!entry.reserved && !editing}
      {...(editing ? { edit: <RenameField entry={entry} newName={h.newName} onDone={(name, byKey) => h.renamed(entry, name, byKey)} /> } : {})}
      {...(fold ? { fold } : {})}
      className={[stateClass(entry, h), className].filter(Boolean).join(" ")}
    />
  );
}

/** A name on one line, cut in the middle with its extension kept, or whole over two lines (`wrap`); KOS's own says why it cannot be changed. */
export function EntryName({ entry, wrap = false }: { entry: DirEntry; wrap?: boolean }): ReactElement {
  if (entry.reserved) {
    return (
      <Tooltip tip={RESERVED_TIP}>
        <span className="finder-name">{entry.name}</span>
      </Tooltip>
    );
  }
  if (wrap) {
    return (
      <span className="finder-name finder-name--wrap" title={entry.name}>
        {entry.name}
      </span>
    );
  }
  return <FitName name={entry.name} isFile={entry.kind === "file"} className="finder-name" />;
}

/**
 * The field a name becomes while it is renamed: Return keeps it, Escape
 * leaves it, the name chosen without its extension. The one field that
 * takes the focus on a phone unasked, as the phone's own Files does: the
 * owner asked to rename.
 */
export function RenameField({ entry, newName, onDone }: { entry: DirEntry; newName: RefObject<string | null>; onDone: (name: string | null, byKey: boolean) => void }): ReactElement {
  const field = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.focus();
    // Typed in already: the caret after it, for the rest.
    if (newName.current !== null) return el.setSelectionRange(el.value.length, el.value.length);
    const dot = entry.kind === "file" ? el.value.lastIndexOf(".") : -1;
    el.setSelectionRange(0, dot > 0 ? dot : el.value.length);
  }, [entry.kind, newName]);
  const settle = (name: string | null, byKey: boolean): void => {
    if (settled.current) return;
    settled.current = true;
    newName.current = null;
    onDone(name, byKey);
  };
  return (
    <input
      ref={field}
      className="finder-rename"
      defaultValue={newName.current ?? entry.name}
      onChange={(e) => void (newName.current = e.currentTarget.value)}
      aria-label={`Rename ${entry.name}`}
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      enterKeyHint="done"
      // A row dragged from inside its field would move the file, not the caret.
      onDragStart={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.nativeEvent.isComposing) settle(e.currentTarget.value, true);
        else if (e.key === "Escape") settle(null, true);
      }}
      // A press away keeps what was typed.
      onBlur={(e) => settle(e.currentTarget.value, false)}
    />
  );
}
