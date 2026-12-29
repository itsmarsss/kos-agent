import type { ReactElement, ReactNode } from "react";

/**
 * A tile: one rich thing in a phone's list (a project, an artifact, a
 * build), the second of a phone's two surfaces (docs/design.md, Phone; a
 * simple thing is a `Row`). A filled, rounded box inset by the gutter, its
 * lead (a mark, a capture), then at most three lines: the title alone on its
 * line, one line of meta (its bits joined by dots), and one line of note
 * only when there is something to say (what failed, in its tone). No pill on
 * the title's line, no rule inside, no button: a tap opens it, a long press
 * opens its menu (`data-hold-id`, `useHeldMenu`'s `area` on the list).
 */
export interface TileProps {
  id: string;
  title: string;
  /** Where a tap goes: a link (a page of its own), or `onOpen`. */
  href?: string;
  onOpen?: (id: string) => void;
  lead?: ReactNode;
  /** The one quiet line under the title. */
  meta?: readonly ReactNode[];
  /** When, at that line's right edge: the bits before it give way, never the time. */
  time?: ReactNode;
  /** One more line, only when it says something: a failure, a last line of output. */
  note?: ReactNode;
  tone?: "danger" | "warn" | "muted";
  /** Its menu is open. */
  held?: boolean;
  /** Put away (archived): drawn quieter rather than labelled. */
  quiet?: boolean;
  /** In a keyed list, whether the keys are here. */
  current?: boolean;
  onFocus?: (id: string) => void;
  /** After the words: the way to its menu for assistive tech (`HoldMore`), or its own buttons (an ask's). */
  children?: ReactNode;
  className?: string;
}

export function Tile({ id, title, href, onOpen, lead, meta = [], time, note, tone = "muted", held = false, quiet = false, current, onFocus, children, className }: TileProps): ReactElement {
  const shown = meta.filter((m) => m !== null && m !== undefined && m !== false && m !== "");
  const tab = current === false ? -1 : 0;
  return (
    <li className={["tile", held && "is-held", quiet && "is-quiet", className].filter(Boolean).join(" ")} data-row-id={id} data-hold-id={id}>
      {lead !== undefined && <span className="tile-lead">{lead}</span>}
      <span className="tile-words">
        {href !== undefined ? (
          <a className="tile-title tile-open" data-row-main="" href={href} tabIndex={tab} onFocus={() => onFocus?.(id)}>
            {title}
          </a>
        ) : (
          <button type="button" className="tile-title tile-open" data-row-main="" tabIndex={tab} onFocus={() => onFocus?.(id)} onClick={() => onOpen?.(id)}>
            {title}
          </button>
        )}
        {(shown.length > 0 || time !== undefined) && (
          <span className="tile-meta">
            <span className="tile-bits">
              {shown.map((bit, i) => (
                <span key={i} className="list-row-bit">
                  {bit}
                </span>
              ))}
            </span>
            {time !== undefined && <span className="tile-time">{time}</span>}
          </span>
        )}
        {note !== undefined && note !== null && note !== false && (
          <span className="tile-note" data-tone={tone}>
            {note}
          </span>
        )}
      </span>
      {children}
    </li>
  );
}
