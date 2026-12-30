import { EASE } from "@kos/shared";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from "react";

import { showChosen, useEdgeFade } from "./edgefade.js";
import { PHONE_WIDTH } from "./formfactor.js";
import { ChevronDown, CloseIcon } from "./icons.js";
import { Chips, IconButton, type ChipOption } from "./kit.js";
import { GroupHead } from "./PageParts.js";
import { useSheetMode } from "./sheetDrag.js";
import { motionStill } from "./still.js";
import { ShortTimes } from "./When.js";

/**
 * One row, one list, one bar over it: the pieces every list page is drawn
 * with (docs/components.md, Lists). Six lists had six row styles at row
 * heights from 34 to 160 px; these are the one.
 *
 * A row is a lead (the kind's icon on its tone, or a face), a title over a
 * faint line of meta, and at its right one status and the time. Under the
 * pointer or the focus the row's actions take the time's place, in the
 * same box, so nothing moves. A row that asks for something (a failure)
 * ends with its one action, always there, the trail's gap after the time.
 *
 * On a phone the row is two lines, each with its own end: the title and the
 * time, then what it is and its state.
 */

/** The lead's tone: the tint its icon sits on. */
export type RowTone = "accent" | "ok" | "warn" | "danger" | "violet" | "muted";

/** Two lines (56 px), one (40 px) or compact (34 px, Files and steps). */
export type RowSize = "two" | "one" | "compact";

export interface RowProps {
  /** What the list knows the row by: the keys and the choice use it. */
  id: string;
  title: ReactNode;
  /** The row's name for a screen reader when its title is not plain words. */
  label?: string;
  /** The kind's icon on its tone, or a face. */
  lead?: ReactNode;
  tone?: RowTone;
  /** A lead that draws its own ground (a face): no tile under it. */
  bareLead?: boolean;
  /** The faint line under the title, its bits joined by dots. */
  meta?: readonly ReactNode[];
  /** The one state at the right; on a phone, the end of the line under the title. Something to read: a phone draws it inside the row's own press, so what is pressed goes in `action`. */
  status?: ReactNode;
  /** When, right-aligned at one width; on a phone, the end of the title's line. */
  time?: ReactNode;
  /** Something in it is newer than the owner has seen: a dot after its name, or on a phone before its time, the name heavier. */
  unread?: boolean;
  /** In the time's place under the pointer or the focus. */
  actions?: ReactNode;
  /** The one thing to do about the row (a failure's Fix), always there, last in the trail: after the time, at the row's edge. */
  action?: ReactNode;
  /**
   * A finger's long press on the row, and where the finger is: for the row's
   * menu (`useHeldMenu`), which holds what a pointer has in `actions` and the
   * row's own verbs, Select among them where the list chooses (a finger has
   * no hover, and a phone's row keeps no column of icons). It wins over
   * `onChoose`: a long press means one thing in every list. At a phone's
   * width a right click opens the same menu, and a button only assistive
   * tech meets ("More for <name>") does too.
   */
  onHold?: (id: string, at: { x: number; y: number }) => void;
  /** Its menu is open: the row is lit as a pressed one is. */
  held?: boolean;
  size?: RowSize;
  /** Put away (archived, in the trash): drawn quieter rather than labelled. */
  quiet?: boolean;
  /** Shown in the pane beside the list. */
  open?: boolean;
  /** Chosen for a bulk verb: the lead becomes a box. */
  chosen?: boolean;
  /** In a keyed list, whether the keys are here: the one row in its tab order. Left out, the row is a tab stop of its own. */
  current?: boolean;
  /** The row took the focus (a press, a Tab): the keys move here, so j and Shift+j go on from it. */
  onFocus?: (id: string) => void;
  onOpen?: (id: string) => void;
  /** Where it opens, as a link of its own: a new tab or window is the browser's, a plain press is `onOpen`'s. */
  href?: string;
  /** A press on the lead chooses; `extend` with Shift held. On touch a tap on the lead opens, and a long press chooses only where the row has no menu (`onHold`), whose Select does it. */
  onChoose?: (id: string, extend: boolean) => void;
  /** The list is choosing (rows are chosen, or it was asked to Select): a finger's tap anywhere on the row chooses it rather than opening it. */
  choosing?: boolean;
  /** Edited in place: this form takes the words' and the trail's place, the lead kept. */
  edit?: ReactNode;
  /** Rows it holds (a run's steps), folded under it: the chevron at its end opens them in the RowFold `controls` names. */
  fold?: RowFoldControl;
  /** The row can be dragged (a file onto a folder): the list hears the drag as it bubbles, and finds the row by `data-row-id`. */
  draggable?: boolean;
  className?: string;
}

/** A row's fold: whether it is open, the RowFold it opens, what the chevron says, and the press. */
export interface RowFoldControl {
  open: boolean;
  /** The RowFold's id. */
  controls: string;
  /** The chevron's name: "Show the 6 steps". */
  label: string;
  onToggle: (id: string) => void;
}

/** How long a finger rests on a row before its menu opens, and how far it may wander meanwhile. */
export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP = 10;

/**
 * A long press by a finger: `act` once it has rested long enough without
 * moving off, and the press that ends it does nothing more (no click, no
 * callout). A scroll takes the finger away first, so it never chooses.
 */
export function useLongPress(act: (() => void) | undefined): {
  /** What pressed the row last: a finger, a mouse, a pen. */
  by: { readonly current: string };
  onPointerDown: (e: ReactPointerEvent) => void;
  onPointerMove: (e: ReactPointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onClickCapture: (e: ReactMouseEvent) => void;
  onContextMenu: (e: ReactMouseEvent) => void;
} {
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const fired = useRef(false);
  const by = useRef("mouse");
  useEffect(() => () => window.clearTimeout(press.current?.timer), []);
  // The press that chose the row ends after the row has begun choosing (and dropped its long press): its click is still held back.
  const stop = (): void => {
    window.clearTimeout(press.current?.timer);
    press.current = null;
  };
  return {
    by,
    onPointerDown: (e) => {
      // A new press: what the last long press held back (a click that may never have come) is spent.
      fired.current = false;
      by.current = e.pointerType;
      stop();
      if (!act || e.pointerType !== "touch") return;
      const timer = window.setTimeout(() => {
        press.current = null;
        fired.current = true;
        act();
      }, LONG_PRESS_MS);
      press.current = { timer, x: e.clientX, y: e.clientY };
    },
    onPointerMove: (e) => {
      const at = press.current;
      if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > LONG_PRESS_SLOP) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onClickCapture: (e) => {
      if (!fired.current) return;
      fired.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    onContextMenu: (e) => {
      if (press.current || fired.current) e.preventDefault();
    },
  };
}

export function Row(props: RowProps): ReactElement {
  const { id, title, meta = [], size = meta.length > 0 ? "two" : "one", open = false, chosen = false, choosing = false } = props;
  /** Where the finger came down, for a held row's menu. */
  const downAt = useRef({ x: 0, y: 0 });
  // One meaning for a long press: the row's menu where it has one, else (a list with bulk verbs and no menu) the choice. While the list is choosing, a tap chooses and a long press does nothing.
  const { by: pressedBy, onPointerDown: pressDown, onContextMenu: pressMenu, ...longPress } = useLongPress(choosing ? undefined : props.onHold ? () => props.onHold?.(id, downAt.current) : props.onChoose ? () => props.onChoose?.(id, false) : undefined);
  const onPointerDown = (e: ReactPointerEvent): void => {
    downAt.current = { x: e.clientX, y: e.clientY };
    pressDown(e);
  };
  // A phone's width under a mouse: the right click opens what a finger's long press does. A desk keeps its own menus.
  const onContextMenu = (e: ReactMouseEvent): void => {
    pressMenu(e);
    if (e.defaultPrevented || !props.onHold || choosing || pressedBy.current === "touch" || !window.matchMedia?.(PHONE_WIDTH).matches) return;
    e.preventDefault();
    props.onHold(id, { x: e.clientX, y: e.clientY });
  };
  // A phone's row has no hover: its menu's keyboard door is drawn for a phone alone.
  const phone = useSheetMode();
  // Chosen is said with the row's name, as its lead's box says it to the eye.
  const plainName = props.label ?? (typeof title === "string" ? title : undefined);
  const said = [props.unread && "unread", chosen && "chosen"].filter(Boolean);
  const name = said.length > 0 && plainName !== undefined ? [plainName, ...said].join(", ") : props.label;
  const shown = meta.filter((m) => m !== null && m !== undefined && m !== false && m !== "");
  const classes = ["list-row", `list-row--${size}`, open && "is-open", chosen && "is-chosen", props.held && "is-held", props.unread && "is-unread", props.quiet && "is-quiet", props.edit !== undefined && "is-editing", props.className].filter(Boolean).join(" ");
  const leadTile = props.lead !== undefined && (
    <span className={`list-row-tile${props.bareLead ? " list-row-tile--bare" : ""}`} data-tone={props.tone}>
      {props.lead}
    </span>
  );
  /*
   * A phone's row of two lines gives each its own end: the title and when,
   * what it is and its state. Each line cuts only its own words. A row of one
   * line keeps the state and the time at its end, each in its own place. What
   * a row has to say never changes how many lines it is: the list's rows are
   * all of one kind (docs/components.md, Row).
   */
  const has = (n: ReactNode): boolean => n !== undefined && n !== null && n !== false && n !== "";
  const dot = props.unread && <span className="unread-dot" aria-hidden="true" />;
  const time = phone && has(props.time) ? <ShortTimes.Provider value>{dot}{props.time}</ShortTimes.Provider> : phone && dot ? dot : props.time;
  const lined = phone && size === "two";
  const endsId = useId();
  const atEnd = phone && size === "one" && props.action === undefined && (has(props.time) || has(props.status));
  const ends = lined ? [has(time) && `${endsId}t`, has(props.status) && `${endsId}s`].filter(Boolean).join(" ") : atEnd ? `${endsId}e` : "";
  const titleLine = <span className="list-row-title">{typeof title === "string" ? <span className="list-row-title-text">{title}</span> : title}{!phone && dot}</span>;
  const words = lined ? (
    <>
      <span className="list-row-line">
        {titleLine}
        {has(time) && (
          <span id={`${endsId}t`} className="list-row-time">
            {time}
          </span>
        )}
      </span>
      {(shown.length > 0 || has(props.status)) && (
        <span className="list-row-line">
          <span className="list-row-meta">
            {shown.map((bit, i) => (
              <span key={i} className="list-row-bit">
                {bit}
              </span>
            ))}
          </span>
          {has(props.status) && (
            <span id={`${endsId}s`} className="list-row-state">
              {props.status}
            </span>
          )}
        </span>
      )}
    </>
  ) : (
    <>
      {titleLine}
      {size !== "compact" && shown.length > 0 && (
        <span className="list-row-meta">
          {shown.map((bit, i) => (
            <span key={i} className="list-row-bit">
              {bit}
            </span>
          ))}
        </span>
      )}
    </>
  );
  // One of the two, typed as the button: what it is given is the same but for where it goes.
  const Main = (props.href === undefined ? "button" : "a") as "button";
  return (
    <li className={classes} data-row-id={id} {...(props.draggable ? { draggable: true } : {})} {...(props.onHold ? { "data-row-hold": "" } : {})} onPointerDown={onPointerDown} onContextMenu={onContextMenu} {...longPress}>
      {props.onChoose ? (
        <button
          type="button"
          className="list-row-lead"
          role="checkbox"
          aria-checked={chosen}
          aria-label={`Choose ${props.label ?? (typeof title === "string" ? title : id)}`}
          tabIndex={-1}
          onClick={(e) => {
            // A finger's tap on the lead opens the row, as the rest of the row does, unless the list is choosing.
            if (pressedBy.current === "touch" && !choosing && props.onOpen) props.onOpen(id);
            else props.onChoose?.(id, e.shiftKey);
          }}
        >
          {chosen ? <span className="list-row-box" aria-hidden="true" /> : leadTile}
        </button>
      ) : (
        leadTile !== false && <span className="list-row-lead">{leadTile}</span>
      )}
      {props.edit !== undefined ? (
        <div className="list-row-edit">{props.edit}</div>
      ) : props.onOpen ? (
        <Main
          {...(props.href === undefined ? { type: "button" as const } : { href: props.href })}
          className="list-row-main"
          data-row-main=""
          tabIndex={props.current === false ? -1 : 0}
          {...(open ? { "aria-current": "true" as const } : {})}
          {...(name !== undefined ? { "aria-label": name } : {})}
          {...(ends ? { "aria-describedby": ends } : {})}
          onFocus={() => props.onFocus?.(id)}
          onClick={(e) => {
            // Cmd or Ctrl chooses rather than opens, as in a file list; Shift chooses on from the last one chosen; while the list is choosing, a finger's tap does.
            if (props.onChoose && ((choosing && pressedBy.current === "touch") || e.metaKey || e.ctrlKey || e.shiftKey)) {
              e.preventDefault();
              props.onChoose(id, e.shiftKey);
              return;
            }
            if (props.href !== undefined) {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
            }
            props.onOpen?.(id);
          }}
        >
          {words}
        </Main>
      ) : (
        <span className="list-row-main list-row-main--still">{words}</span>
      )}
      {/* On a phone, where the row has no buttons of its own: a desk reaches these verbs by them. */}
      {phone && props.onHold && props.edit === undefined && (
        <button
          type="button"
          className="list-row-more sr-only"
          aria-haspopup="menu"
          aria-label={`More for ${plainName ?? id}`}
          // The next Tab stop after the row it belongs to, and only that row's: the list's one stop stays one row.
          tabIndex={props.current === false ? -1 : 0}
          onClick={(e) => {
            const box = e.currentTarget.closest("li")?.getBoundingClientRect();
            props.onHold?.(id, { x: (box?.left ?? 0) + 16, y: (box?.bottom ?? 0) - 8 });
          }}
        />
      )}
      {props.edit === undefined && (
        <span className="list-row-trail" {...(atEnd ? { id: `${endsId}e` } : {})}>
          {!lined && props.status}
          {((!lined && time !== undefined) || (!phone && props.actions !== undefined)) && (
            <span className="list-row-end">
              {time !== undefined && <span className="list-row-time">{time}</span>}
              {!phone && props.actions !== undefined && <span className="list-row-acts">{props.actions}</span>}
            </span>
          )}
          {/* A phone's row that has a menu keeps its action there. */}
          {props.action !== undefined && !(phone && props.onHold) && <span className="list-row-action">{props.action}</span>}
          {props.fold && (
            <button
              type="button"
              className={`list-row-fold-btn${props.fold.open ? " is-open" : ""}`}
              aria-expanded={props.fold.open}
              aria-controls={props.fold.controls}
              aria-label={props.fold.label}
              tabIndex={props.current === false ? -1 : 0}
              onClick={() => props.fold?.onToggle(id)}
            >
              <ChevronDown size={14} title="" />
            </button>
          )}
        </span>
      )}
    </li>
  );
}

/**
 * Rows under their group's head, in the settings card's frame: one border
 * round the group, a hairline between rows. `bare` drops the frame, for rows
 * inside a pane or a card that is already the box.
 */
export function RowGroup({ title, count, said = false, action, label, bare = false, empty, children }: { title?: ReactNode; count?: number; /** The page already says this same figure (Count's `said`): a group that is the whole list. */ said?: boolean; action?: ReactNode; label?: string; bare?: boolean; /** What the group says while it holds nothing, on its rows' own edge and at a row's height. */ empty?: string | false; children?: ReactNode }): ReactElement {
  const list = (
    <ul className={`list-rows${bare ? " list-rows--bare" : ""}`} aria-label={label ?? (typeof title === "string" ? title : undefined)}>
      {children}
      {empty && <li className={`list-row list-row--${bare ? "compact" : "one"} list-row--empty`}>{empty}</li>}
    </ul>
  );
  if (title === undefined) return list;
  return (
    <section className="list-rows-section">
      <GroupHead title={title} {...(count !== undefined ? { count, said } : {})} {...(action ? { action } : {})} />
      {list}
    </section>
  );
}

/**
 * What a row holds, under it while it is unfolded: its own small rows
 * (compact, words rather than buttons unless they open something), set in
 * to the row's title. The row's `fold` names this by `id`. It opens on the
 * one ease, from nothing to its height; while what it holds is read
 * (`reading`, how many rows will come), it holds their room, so nothing
 * moves when they come.
 */
export function RowFold({ id, label, reading, children }: { id: string; label: string; reading?: number; children?: ReactNode }): ReactElement {
  const box = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof el.animate !== "function" || motionStill()) return;
    el.style.overflow = "hidden";
    const opening = el.animate([{ height: "0px", opacity: 0 }, { height: `${el.offsetHeight}px`, opacity: 1 }], { duration: EASE.duration * 1000, easing: `cubic-bezier(${EASE.curve.join(", ")})` });
    const done = (): void => void (el.style.overflow = "");
    opening.finished.then(done, done);
    return () => opening.cancel();
  }, []);
  return (
    <li className="list-row-fold" id={id} ref={box}>
      <ul className="list-rows list-rows--bare list-rows--fold" aria-label={label} {...(reading !== undefined ? { "aria-busy": true } : {})}>
        {reading !== undefined
          ? Array.from({ length: Math.max(1, reading) }, (_, i) => (
              <li key={i} className="list-row list-row--compact" aria-hidden="true">
                <span className="list-row-lead" />
                <span className="list-row-main list-row-main--still">
                  <SkeletonLine className="list-row-title" />
                </span>
              </li>
            ))
          : children}
      </ul>
    </li>
  );
}

/** A skeleton in a row's line, as tall as the line's words would be: a space in its type holds the height. */
function SkeletonLine({ className, meta = false }: { className: string; meta?: boolean }): ReactElement {
  return (
    <span className={`${className} list-row-skel`}>
      <span className={`skeleton list-row-skel-line${meta ? " list-row-skel-line--meta" : ""}`} />
      {"\u00a0"}
    </span>
  );
}

/** A list being read: its group's frame with a few rows' skeletons at the rows' own height, so nothing moves when they come. */
export function RowsLoading({ rows = 3, label = "Loading", bare = false }: { rows?: number; label?: string; bare?: boolean }): ReactElement {
  return (
    <ul className={`list-rows list-rows--loading${bare ? " list-rows--bare" : ""}`} aria-label={label} aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="list-row list-row--two" aria-hidden="true">
          <span className="list-row-lead">
            <span className="skeleton list-row-skel-lead" />
          </span>
          <span className="list-row-main list-row-main--still">
            <SkeletonLine className="list-row-title" />
            <SkeletonLine className="list-row-meta" meta />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A choice over the list: its options, the one chosen, and what a press does. */
export interface ListChoice<V extends string> {
  options: readonly ChipOption<V>[];
  value: V;
  onChange: (value: V) => void;
  /** What the choice is, for a screen reader: "Sub-pages", "Show". */
  label: string;
}

/** Layers to show or hide, each on or off on its own (a calendar's sources): a chip each, pressed while shown. */
export interface ListToggles {
  /** What they are, for a screen reader: "What is shown". */
  label: string;
  options: readonly { id: string; label: ReactNode; on: boolean; title?: string; disabled?: boolean }[];
  onToggle: (id: string) => void;
}

/** A page's sub-pages, each a link of its own: the one shown, and how the app follows a press (in place of the link). */
export interface SubPages {
  label: string;
  current: string;
  pages: readonly { id: string; label: ReactNode; href: string }[];
  /** A plain press: the app's own way there (one that replaces the entry); a new tab or window stays the browser's. */
  onGo?: (href: string) => void;
}

/**
 * The one row under the PageBar: the sub-pages first (a segmented row of
 * links), the filters as chips (each with its count in the label), a select
 * for a long list (a project), layers each shown or hidden on their own
 * (`toggles`), and a quiet tail (a count, a hint). Search is
 * never here; it is the PageBar's. One at most under a bar; while rows are
 * chosen the BulkBar takes its place.
 */
export function FilterBar<F extends string>({ pages, chips, toggles, select, tail }: { pages?: SubPages; chips?: ListChoice<F>; toggles?: ListToggles; select?: ReactNode; tail?: ReactNode }): ReactElement {
  return (
    <div className={`list-filter-bar${pages ? " list-filter-bar--pages" : ""}`} data-heads="">
      {pages && (
        <nav className="list-pages" aria-label={pages.label}>
          {pages.pages.map((p) => (
            <a
              key={p.id}
              href={p.href}
              className="list-page"
              aria-current={p.id === pages.current ? "page" : undefined}
              onClick={(e) => {
                if (!pages.onGo || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                pages.onGo(p.href);
              }}
            >
              {p.label}
            </a>
          ))}
        </nav>
      )}
      {chips && <Chips options={chips.options} selected={chips.value} onChoose={chips.onChange} label={chips.label} small scroll />}
      {toggles && (
        <div className="chips chips--sm chips--scroll" role="group" aria-label={toggles.label}>
          {toggles.options.map((o) => (
            <button key={o.id} type="button" aria-pressed={o.on} title={o.title} disabled={o.disabled} onClick={() => toggles.onToggle(o.id)}>
              {o.label}
            </button>
          ))}
        </div>
      )}
      {select}
      {tail !== undefined && <span className="list-filter-tail">{tail}</span>}
    </div>
  );
}

/**
 * One choice as chips in a row that never wraps: where a phone has no room
 * for all of them the row scrolls to the window's edges, fading at an end with
 * more past it, and the one chosen is brought into sight.
 */
export function ChipBar<V extends string>({ options, value, onChange, label }: ListChoice<V>): ReactElement {
  const bar = useEdgeFade<HTMLDivElement>(".chips");
  useLayoutEffect(() => showChosen(bar.current?.querySelector<HTMLElement>(".chips") ?? null, '[aria-pressed="true"]'), [bar, value]);
  return (
    <div ref={bar} className="list-filter-bar list-filter-bar--strip" data-heads="">
      <Chips options={options} selected={value} onChoose={onChange} label={label} small scroll />
    </div>
  );
}

/**
 * The FilterBar's place while rows are chosen, at its height: how many, the
 * verbs for them, and the × that clears the choice. A reversible verb acts
 * at once with an Undo toast; an irreversible one is a ConfirmButton.
 */
export function BulkBar({ count, noun, onClear, children }: { count: number; noun: { one: string; many: string }; onClear: () => void; children?: ReactNode }): ReactElement {
  // Asked to Select before anything is chosen: what to do, not a count of none.
  const words = count === 0 ? `Choose ${noun.many}` : `${count} ${count === 1 ? noun.one : noun.many} chosen`;
  return (
    <div className="list-bulk" data-heads="" role="toolbar" aria-label={words}>
      <span className="list-bulk-count" aria-live="polite">
        {words}
      </span>
      <span className="list-bulk-verbs">{children}</span>
      <IconButton tone="bare" label="Clear the choice" onClick={onClear}>
        <CloseIcon size={14} title="" />
      </IconButton>
    </div>
  );
}

/** What is chosen in a list, and the moves that change it. */
export interface Choice {
  chosen: ReadonlySet<string>;
  /** Choose or unchoose one; `extend` chooses every row from the last one chosen to this. */
  toggle: (id: string, extend?: boolean) => void;
  /** Shift and a move: every row from the last one chosen (or `from`, when none is) to this, chosen, none let go. */
  extend: (id: string, from: string) => void;
  all: () => void;
  clear: () => void;
}

/**
 * The choice over a list's rows, by id: x or a press on the lead chooses,
 * Shift extends from the last row chosen, every shown row at once, none.
 * Rows no longer shown (filtered out, gone) leave the choice.
 */
export function useChoice(ids: readonly string[]): Choice {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const shown = useMemo(() => new Set(ids), [ids]);
  const chosen = useMemo(() => {
    const kept = [...picked].filter((id) => shown.has(id));
    return kept.length === picked.size ? picked : new Set(kept);
  }, [picked, shown]);
  // A row filtered out or gone leaves the choice for good, not until the filter is cleared.
  useEffect(() => {
    if (chosen !== picked) setPicked(chosen);
  }, [chosen, picked]);

  const toggle = useCallback(
    (id: string, extend = false): void => {
      const from = anchor.current === null ? -1 : ids.indexOf(anchor.current);
      const to = ids.indexOf(id);
      setPicked((prev) => {
        const next = new Set([...prev].filter((p) => shown.has(p)));
        if (extend && from >= 0 && to >= 0) {
          const [a, b] = from < to ? [from, to] : [to, from];
          for (const each of ids.slice(a, b + 1)) next.add(each);
        } else if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      anchor.current = id;
    },
    [ids, shown],
  );
  const extend = useCallback(
    (id: string, from: string): void => {
      if (anchor.current === null || !shown.has(anchor.current)) anchor.current = from;
      const a = ids.indexOf(anchor.current);
      const b = ids.indexOf(id);
      if (a < 0 || b < 0) return;
      const [lo, hi] = a < b ? [a, b] : [b, a];
      setPicked((prev) => new Set([...[...prev].filter((p) => shown.has(p)), ...ids.slice(lo, hi + 1)]));
    },
    [ids, shown],
  );
  const all = useCallback(() => setPicked(new Set(ids)), [ids]);
  const clear = useCallback(() => {
    anchor.current = null;
    setPicked(new Set());
  }, []);
  return { chosen, toggle, extend, all, clear };
}
