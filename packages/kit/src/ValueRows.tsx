import { AnimatePresence, m, useReducedMotionConfig } from "motion/react";
import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { ChevronRight } from "./icons.js";
import { Leaves } from "./Leaves.js";
import { inPlace, spring } from "./motion.js";
import { bringIn } from "./sending.js";
import { EDITABLE, isFinger } from "./useFocusTrap.js";

/**
 * A thing as rows, each its name and its value, that a sheet opens on in
 * place of a form (docs/components.md, Rows first). A press on a row opens
 * what changes it, under it and nothing else: one row is open at a time. A
 * plain choice or a switch is the row's own control instead, a press away
 * as it ever was. What is unset and rare waits behind one More row that
 * names it, and has a row of its own, in its own place, the next time the
 * sheet opens with it set.
 */

export interface ValueRowSpec {
  id: string;
  label: string;
  /** What it is now. Never a secret: a row says that one is set. */
  value?: ReactNode;
  /** A second, quieter line: where the value stands. */
  detail?: ReactNode;
  /** Nothing is set: its value is quieter. */
  unset?: boolean;
  /** Unset, and seldom set: it waits behind More. Read as the row first comes, so a row set meanwhile does not move under the owner. */
  rare?: boolean;
  /** Not saved yet: a dot after the name, said as "changed". */
  changed?: boolean;
  /** Why its change was not taken: said on the row while it is shut, and at the head of what it opens, in sight however long that is. */
  problem?: string | null;
  /** Its value is this control (a select): there is nothing to open. */
  control?: ReactNode;
  /** A switch, at the row's end after a name that may run long. */
  toggle?: ReactNode;
  /** What a switch as it stands opens the way to: a warning under it. */
  note?: ReactNode;
  /** What changes it, opened by a press; kept as it was left while the row is shut, so nothing typed is lost. With neither this nor a control, the row only says what is so. */
  editor?: ReactNode;
  /** Its editor is words to type: they take the focus as it opens, except under a finger, where the keyboard waits for a tap. */
  types?: boolean;
}

export interface ValueRowsProps {
  rows: readonly ValueRowSpec[];
  /** The one that is open. */
  open: string | null;
  onOpen: (id: string | null) => void;
}

/**
 * The rows of one opening of a sheet: mounted anew each time it opens, as
 * what waits behind More is settled then.
 */
export function ValueRows({ rows, open, onOpen }: ValueRowsProps): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  /** Which rows wait behind More, each as it first came. */
  const [waits] = useState(() => new Map<string, boolean>());
  for (const row of rows) if (!waits.has(row.id)) waits.set(row.id, row.rare === true);
  const [all, setAll] = useState(false);
  const more = rows.filter((r) => waits.get(r.id));
  // One that has to be seen (a refused save opens its row, or says so on it) is not left behind More, and brings the others with it.
  const must = more.some((r) => r.id === open || Boolean(r.problem));
  if (must && !all) setAll(true);
  const first = more[0]?.id;
  // The focus goes on from More, which is gone, to the first row it held.
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (!all || !pressed.current) return;
    pressed.current = false;
    box.current?.querySelector<HTMLElement>(`[data-value-row="${first}"] button`)?.focus({ preventScroll: true });
  }, [all, first]);
  return (
    <div className="value-rows" ref={box}>
      <AnimatePresence initial={false}>
        {rows
          .filter((r) => all || !waits.get(r.id))
          .map((r) => (
            <Comes key={r.id}>
              <ValueRow row={r} open={open === r.id} onToggle={() => onOpen(open === r.id ? null : r.id)} />
            </Comes>
          ))}
        {more.length > 0 && !all && (
          <Comes key="more">
            <button
              type="button"
              className="value-row-head"
              aria-expanded={false}
              onClick={() => {
                pressed.current = true;
                setAll(true);
              }}
            >
              <span className="value-row-name">More</span>{" "}
              <span className="value-row-value is-unset">
                <span>
                  <span className="value-row-words">{sentence(more.map((r) => r.label))}</span>
                </span>
              </span>
              <Chevron />
            </button>
          </Comes>
        )}
      </AnimatePresence>
    </div>
  );
}

/** "Check first, project, fixed post": the names as one line. */
function sentence(names: readonly string[]): string {
  return names.map((n, i) => (i === 0 ? n : n.charAt(0).toLowerCase() + n.slice(1))).join(", ");
}

const Chevron = (): ReactElement => (
  <span className="value-row-chevron" aria-hidden="true">
    <ChevronRight size={14} title="" />
  </span>
);

/** A row that comes to the others or goes from them (what More held, More itself, one that another's value calls for): by its height, the rest moving with it. */
function Comes({ children }: { children: ReactNode }): ReactElement {
  const still = useReducedMotionConfig() === true;
  const moves = (fade: typeof inPlace.enter | typeof inPlace.exit): object => (still ? { duration: 0 } : { height: spring, opacity: fade });
  return (
    <Leaves back={false} part>
      <m.div className="value-row-comes" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1, transition: moves(inPlace.enter) }} exit={{ height: 0, opacity: 0, transition: moves(inPlace.exit) }}>
        {children}
      </m.div>
    </Leaves>
  );
}

function ValueRow({ row, open, onToggle }: { row: ValueRowSpec; open: boolean; onToggle: () => void }): ReactElement {
  const id = useId();
  const opens = row.editor !== undefined;
  /** Its editor is in the page from its first opening on. */
  const [born, setBorn] = useState(open);
  if (open && !born) setBorn(true);
  const box = useRef<HTMLDivElement>(null);
  const { changed = false } = row;
  const noted = row.note !== undefined;
  const faulty = Boolean(row.problem);
  // A select or a switch is named by itself, not by its row: what the row says of it is tied to it here, beside what it says itself.
  useLayoutEffect(() => {
    const control = opens ? null : box.current?.querySelector(":scope > .value-row-head button");
    if (!control) return;
    const own = (control.getAttribute("aria-describedby") ?? "").split(" ").filter((d) => d !== "" && !d.startsWith(id));
    const all = [...own, ...(changed ? [`${id}c`] : []), ...(noted ? [`${id}o`] : []), ...(faulty ? [`${id}p`] : [])];
    if (all.length > 0) control.setAttribute("aria-describedby", all.join(" "));
    else control.removeAttribute("aria-describedby");
  }, [id, opens, changed, noted, faulty]);
  const name = (
    <span className="value-row-name" id={`${id}n`}>
      {row.label}
      {row.changed && (
        <span className="value-row-dot" title="Changed">
          <span className="sr-only" id={`${id}c`}>
            , changed
          </span>
        </span>
      )}
    </span>
  );
  const value = (
    <span className={`value-row-value${row.unset ? " is-unset" : ""}`} id={`${id}v`}>
      <span>
        {/* A space between each, for the name a screen reader makes of them. */}
        {row.control ?? (row.value !== undefined && <span className="value-row-words">{row.value}</span>)}{" "}
        {row.detail !== undefined && <span className="value-row-detail">{row.detail}</span>}{" "}
        {opens && !open && row.problem && <span className="field-error">{row.problem}</span>}
      </span>
    </span>
  );
  const said = row.problem && (
    <span className="field-error" role="alert" id={`${id}p`}>
      {row.problem}
    </span>
  );
  return (
    <div ref={box} className={`value-row${open ? " is-open" : ""}${opens ? "" : row.toggle !== undefined ? " value-row--toggle" : row.control !== undefined ? " value-row--control" : " value-row--plain"}`} data-value-row={row.id} data-field={row.label} {...(faulty ? { "data-fault": "" } : {})}>
      {opens ? (
        <button type="button" className="value-row-head" aria-expanded={open} {...(born ? { "aria-controls": `${id}e` } : {})} aria-labelledby={`${id}n ${id}v`} onClick={onToggle}>
          {name}
          {value}
          <Chevron />
        </button>
      ) : row.toggle !== undefined ? (
        // All of the row is the switch's: a press on its words turns it.
        <label className="value-row-head">
          {name}
          {row.toggle}
        </label>
      ) : (
        <div className="value-row-head">
          {name}
          {value}
        </div>
      )}
      {opens ? (
        <Editor id={`${id}e`} label={row.label} born={born} open={open} types={row.types === true}>
          {said}
          {row.editor}
        </Editor>
      ) : (
        <>
          {row.note !== undefined && (
            <p className="value-row-note" role="note" id={`${id}o`}>
              {row.note}
            </p>
          )}
          {said}
        </>
      )}
    </div>
  );
}

/**
 * What changes a row: it opens to its height and closes from it, as a
 * `Collapse` does, but stays in the page shut, once it was opened. What is
 * typed in it (a token above all, which is in no state of the form's) is
 * there when it opens again and when the form is sent.
 */
function Editor({ id, label, born, open, types, children }: { id: string; label: string; born: boolean; open: boolean; types: boolean; children: ReactNode }): ReactElement {
  const still = useReducedMotionConfig() === true;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // What had the focus in it hands it to its row, which a press gives it in some browsers and not in others.
    if (!open && el.contains(document.activeElement)) el.parentElement?.querySelector<HTMLElement>(".value-row-head")?.focus({ preventScroll: true });
    // Shut, it takes no key and is read by nobody from this moment, not from the end of its move.
    el.toggleAttribute("inert", !open);
    if (!open || !types || isFinger()) return;
    el.style.visibility = "visible";
    el.querySelector<HTMLElement>(EDITABLE)?.focus({ preventScroll: true });
  }, [open, born, types]);
  const see = useCallback(() => {
    if (open) bringIn(box.current?.parentElement ?? null, still);
  }, [open, still]);
  const moves = (fade: typeof inPlace.enter | typeof inPlace.exit): object => (still ? { duration: 0 } : { height: spring, opacity: fade });
  // An AnimatePresence of its own: under the rows', whose first ones come unmoved, its first opening would not move either.
  return (
    <AnimatePresence>
      {born && (
        <m.div
          ref={box}
          id={id}
          className="value-row-editor"
          role="group"
          aria-label={label}
          initial={{ height: 0, opacity: 0 }}
          animate={open ? { height: "auto", opacity: 1, visibility: "visible", transition: moves(inPlace.enter) } : { height: 0, opacity: 0, transition: moves(inPlace.exit), transitionEnd: { visibility: "hidden" } }}
          onAnimationComplete={see}
        >
          <div className="value-row-body">{children}</div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
