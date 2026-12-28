import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

import { useEdgeFade } from "./edgefade.js";
import { sheetOpen } from "./layers.js";
import { useOverlayScroll } from "./OverlayScroll.js";
import { PageBar, type OverflowItem, type StatusTone } from "./PageBar.js";
import { PagePushContext, usePagePush } from "./PagePush.js";
import { PaneHead } from "./PageParts.js";
import { usePaneShift } from "./paneShift.js";
import { useFocusTrap } from "./useFocusTrap.js";

/**
 * What a row opens: one pane, drawn by how much room there is
 * (docs/components.md, Lists).
 *
 * - `beside`: 380 px at the list's right, from 1100 px wide, the list giving
 *   way (`usePaneShift`) and still there to step through with j and k.
 * - `sheet`: from the right over the list, between 640 and 1100, the focus
 *   held in it and Escape shutting it.
 * - `page`: below 640, the pane is the page: the PageBar's back returns to
 *   the list, and the primary pair sits in a bar at the thumb.
 *
 * Its head is the PaneHead (mark, title over a line, a pill, what it is
 * for), then its sections, scrolling between the head's edge and the foot:
 * the action row, then the danger line.
 */
export type PaneMode = "beside" | "sheet" | "page";

/** The beside pane's gap under the bar, as a card stands apart from it. */
const PANE_GAP = 8;

/** The widths the pane changes at. */
export const PANE_BESIDE_MIN = 1100;
/** One past the phone's 640 (useSheetMode and the stylesheets' `max-width: 640px`), so a window of exactly 640 is a phone to all three. */
export const PANE_SHEET_MIN = 641;

export function paneModeOf(width: number): PaneMode {
  if (width >= PANE_BESIDE_MIN) return "beside";
  return width >= PANE_SHEET_MIN ? "sheet" : "page";
}

/** The pane's mode for the window as it is, kept as the window changes. */
export function usePaneMode(): PaneMode {
  const read = (): PaneMode => (typeof window === "undefined" || typeof window.matchMedia !== "function" ? "beside" : paneModeOf(window.matchMedia(`(min-width: ${PANE_BESIDE_MIN}px)`).matches ? PANE_BESIDE_MIN : window.matchMedia(`(min-width: ${PANE_SHEET_MIN}px)`).matches ? PANE_SHEET_MIN : 0));
  const [mode, setMode] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const queries = [PANE_BESIDE_MIN, PANE_SHEET_MIN].map((w) => window.matchMedia(`(min-width: ${w}px)`));
    const change = (): void => setMode(read());
    for (const q of queries) q.addEventListener("change", change);
    change();
    return () => {
      for (const q of queries) q.removeEventListener("change", change);
    };
  }, []);
  return mode;
}

const PaneModeContext = createContext<PaneMode | null>(null);

export interface ListLayoutProps {
  /** The page's PageBar. */
  bar: ReactNode;
  /** The FilterBar, or the BulkBar while rows are chosen. */
  filter?: ReactNode;
  /** The DetailPane while a row is open. */
  pane?: ReactNode;
  /** Set by a test, or a page that knows; else the window's. */
  mode?: PaneMode;
  className?: string;
  /** The list: RowGroups, an EmptyState. */
  children: ReactNode;
}

/**
 * A list page's frame: the bar, the one row under it, the list, and the pane
 * beside it, over it, or in its place, by the window's width. On a phone the
 * pane is pushed over the list as a page and taken back off it (`usePagePush`).
 */
export function ListLayout({ bar, filter, pane, mode: given, className, children }: ListLayoutProps): ReactElement {
  const fromWindow = usePaneMode();
  const mode = given ?? fromWindow;
  const open = pane !== undefined && pane !== null && pane !== false;
  const push = usePagePush(mode === "page", open, pane);
  const shift = usePaneShift(mode === "beside", open, pane);
  if (mode === "page") {
    const { stage } = push;
    const moving = stage !== "list" && stage !== "page";
    const cls = ["list-layout", "list-layout--page", stage === "page" && "has-pane", moving && "is-pushing", className].filter(Boolean).join(" ");
    return (
      <div className={cls} ref={push.root}>
        {stage !== "page" && (
          <div className="list-under" ref={push.under} {...(moving ? { inert: true, "aria-hidden": true } : {})}>
            {bar}
            {filter}
            <div className="list-split">
              <div className="list-col">{children}</div>
            </div>
          </div>
        )}
        {stage !== "list" && (
          <div className={`list-over${moving ? " is-floating" : ""}`} ref={push.over}>
            <PagePushContext.Provider value={push.close}>
              <PaneModeContext.Provider value={mode}>{push.pane}</PaneModeContext.Provider>
            </PagePushContext.Provider>
          </div>
        )}
      </div>
    );
  }
  const cls = ["list-layout", `list-layout--${mode}`, open && "has-pane", className].filter(Boolean).join(" ");
  return (
    <div className={cls} ref={shift.root}>
      {bar}
      {filter}
      <div className="list-split">
        <div className="list-col">{children}</div>
        <PaneModeContext.Provider value={mode}>
          <div className="list-aside" {...(open ? {} : { inert: true, "aria-hidden": true })}>
            {shift.pane}
          </div>
        </PaneModeContext.Provider>
      </div>
    </div>
  );
}

export interface DetailPaneProps {
  title: string;
  mark: ReactNode;
  /** The line under the title. */
  sub?: ReactNode;
  /** The state, as a Pill, beside the title. */
  pill?: ReactNode;
  /** The same state as the phone's PageBar says it, while it asks for attention. */
  status?: { tone: StatusTone; word?: string };
  /** What it is for, under the head. */
  desc?: ReactNode;
  /** Small verbs in the head's row beside its state and ×: Edit, as an icon. */
  headActs?: ReactNode;
  onClose: () => void;
  /** Where back goes on a phone: "Blobs". */
  backLabel: string;
  /** The primary pair: first in the action row, in the bottom bar on a phone. */
  primary?: ReactNode;
  /** The rest of the action row; on a phone they are the bar's ⋯ (`menu`). */
  actions?: ReactNode;
  menu?: OverflowItem[];
  /** The danger line at the foot: a ConfirmButton and what it takes away. */
  danger?: ReactNode;
  mode?: PaneMode;
  children?: ReactNode;
}

export function DetailPane(props: DetailPaneProps): ReactElement {
  const fromLayout = useContext(PaneModeContext);
  const fromWindow = usePaneMode();
  const mode = props.mode ?? fromLayout ?? fromWindow;
  const box = useRef<HTMLElement>(null);
  const sheet = mode === "sheet";
  useFocusTrap(box, sheet, { onEscape: props.onClose, stays: !sheet });
  const top = usePaneTop(box, mode === "beside");
  const body = useEdgeFade<HTMLDivElement>(undefined, "y");
  const scrolls = useOverlayScroll(body);
  usePageEscape(mode === "page", props.onClose);
  // A pull from the window's edge shuts the page as its back does.
  const pushClose = useContext(PagePushContext);
  useEffect(() => {
    if (mode !== "page" || !pushClose) return;
    pushClose.current = props.onClose;
    return () => {
      if (pushClose.current === props.onClose) pushClose.current = null;
    };
  }, [mode, pushClose, props.onClose]);

  // As the page, its bar says the title, and the state when there is one: the head keeps the face and the line under it.
  // As the page with nothing of its own to say under the bar's title (no mark, no line), it draws no head at all, not an empty strip.
  const bare = mode === "page" && !props.mark && !props.sub && !props.desc && !props.headActs && !(props.pill && !props.status);
  const head = !bare && (
    <PaneHead mark={props.mark} title={mode === "page" ? "" : props.title} sub={props.sub} pill={mode === "page" && props.status ? undefined : props.pill} desc={props.desc} tools={props.headActs} {...(mode === "page" ? {} : { onClose: props.onClose })} />
  );
  const acts = mode !== "page" && (props.primary || props.actions) && (
    <div className="list-pane-acts">
      {props.primary}
      {props.actions}
    </div>
  );
  const danger = props.danger && <div className="list-pane-danger">{props.danger}</div>;

  if (mode === "page") {
    return (
      <section className="list-pane list-pane--page" aria-label={props.title}>
        <PageBar title={props.title} back={{ label: `Back to ${props.backLabel}`, onBack: props.onClose }} {...(props.status ? { status: props.status } : {})} {...(props.menu ? { menu: props.menu } : {})} />
        <div className="list-pane-body">
          {head}
          {props.children}
        </div>
        {danger}
        {props.primary && <div className="list-pane-bottom">{props.primary}</div>}
      </section>
    );
  }

  const pane = (
    <aside
      ref={box}
      className={`list-pane list-pane--${mode}`}
      aria-label={props.title}
      {...(sheet ? { role: "dialog", "aria-modal": "true" as const } : {})}
      {...(top !== null ? { style: { "--pane-top": `${top}px` } as CSSProperties } : {})}
    >
      <div className="list-pane-body" ref={scrolls}>
        {head}
        {props.children}
      </div>
      {acts}
      {danger}
    </aside>
  );
  // The same boxes beside the list and as a sheet, unstyled beside it, so a window crossing 1100 px keeps what was typed.
  return (
    <Seat over={sheet}>
      <div className={sheet ? "list-pane-backdrop" : "list-pane-seat"} {...(sheet ? { onClick: props.onClose } : {})}>
        <div className={sheet ? "list-pane-sheet" : "list-pane-seat"} {...(sheet ? { onClick: (e) => e.stopPropagation() } : {})}>
          {pane}
        </div>
      </div>
    </Seat>
  );
}

/** One place in the tree whose elements sit here, or over the page at the body's end: moved between the two, never made again. */
function Seat({ over, children }: { over: boolean; children: ReactNode }): ReactElement {
  const [box] = useState(() => {
    const el = document.createElement("div");
    el.className = "list-pane-seat";
    return el;
  });
  return (
    <>
      {/* Before the portal, so what is in it is in the document when its own effects run. */}
      <SeatPlace box={box} over={over} />
      {createPortal(children, box)}
    </>
  );
}

function SeatPlace({ box, over }: { box: HTMLElement; over: boolean }): ReactElement {
  const here = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (over) moveInto(document.body, box);
    else if (here.current?.parentElement) moveInto(here.current.parentElement, box, here.current);
  }, [box, over]);
  useLayoutEffect(() => () => box.remove(), [box]);
  return <span ref={here} hidden />;
}

/** `box` moved into `parent` with its focus, its selection and its scrolling: by `moveBefore` where the browser has it, else by hand. */
function moveInto(parent: HTMLElement, box: HTMLElement, before: Element | null = null): void {
  if (!box.isConnected) return void parent.insertBefore(box, before);
  const mover = parent as HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void };
  if (mover.moveBefore) return mover.moveBefore(box, before);
  const at = document.activeElement;
  const scrolled = [...box.querySelectorAll<HTMLElement>("*")].filter((el) => el.scrollTop > 0).map((el) => [el, el.scrollTop] as const);
  parent.insertBefore(box, before);
  for (const [el, top] of scrolled) el.scrollTop = top;
  // A field keeps its selection while it is out of the focus.
  if (at instanceof HTMLElement && box.contains(at)) at.focus({ preventScroll: true });
}

/** As the page, Escape is back to the list, as the sheet's is; not while typing or under a sheet of its own. */
function usePageEscape(on: boolean, onClose: () => void): void {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || e.defaultPrevented || sheetOpen()) return;
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only'], [role='menu'], [role='dialog']")) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);
}

/**
 * Where a pane beside the list starts in the window: under the bar once the
 * page has scrolled, else where the list starts, so it fills down to the
 * window's foot and its danger line is never below it.
 */
function usePaneTop(box: RefObject<HTMLElement | null>, on: boolean): number | null {
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!on) return;
    const el = box.current;
    const split = el?.closest(".list-split") ?? el?.parentElement;
    if (!el || !split) return;
    let frame = 0;
    const read = (): void => {
      frame = 0;
      const bar = parseFloat(getComputedStyle(el).getPropertyValue("--pane-stick")) || 48;
      // A card under the bar: never closer to it than the gap it keeps.
      setTop(Math.max(bar + PANE_GAP, Math.round(split.getBoundingClientRect().top)));
    };
    const soon = (): void => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", soon, { passive: true });
    window.addEventListener("resize", soon);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", soon);
      window.removeEventListener("resize", soon);
    };
  }, [box, on]);
  return top;
}

/** A section of a pane: its small label, then what it holds. */
export function PaneSection({ label, action, children }: { label?: string; action?: ReactNode; children: ReactNode }): ReactElement {
  return (
    <section className="list-pane-section" {...(label ? { "aria-label": label } : {})}>
      {label && (
        <div className="list-pane-section-head">
          <h3 className="label">{label}</h3>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** A pane's facts: a word at the left, its value at the right. */
export function Facts({ facts }: { facts: readonly { label: string; value: ReactNode }[] }): ReactElement {
  return (
    <dl className="list-facts">
      {facts.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
