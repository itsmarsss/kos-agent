import { Component, createContext, createRef, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type RefCallback, type RefObject } from "react";
import { createPortal } from "react-dom";
import { m } from "motion/react";

import { useEdgeFade } from "./edgefade.js";
import { BESIDE_WIDTH, SHEET_WIDTH } from "./formfactor.js";
import { sheetOpen } from "./layers.js";
import { Leaves } from "./Leaves.js";
import { ease, fromSide, spring } from "./motion.js";
import { useOverlayScroll } from "./OverlayScroll.js";
import { PageBar, type OverflowItem, type StatusTone } from "./PageBar.js";
import { PagePushContext, usePagePush } from "./PagePush.js";
import { PaneHead } from "./PageParts.js";
import { PaneRoom } from "./paneroom.js";
import { usePaneShift } from "./paneShift.js";
import { PaneStayContext, usePaneStay } from "./paneStay.js";
import { usePaneMoves, useRowMoves } from "./rowMoves.js";
import { topGround } from "./topstrip.js";
import { useFocusTrap } from "./useFocusTrap.js";

/**
 * What a row opens: one pane, drawn by how much room there is
 * (docs/components.md, Lists).
 *
 * - `beside`: 380 px at the list's right, from 1100 px wide (or where the
 *   shell says the page has the room, `PaneRoom`), the list giving way
 *   (`usePaneShift`) and still there to step through with j and k.
 * - `sheet`: from the right over the list, between 640 and that, the focus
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

/** What the window's width alone has room for, kept as it changes: a page with no list and pane asks this. */
export function useWindowMode(): PaneMode {
  const read = (): PaneMode => (typeof window === "undefined" || typeof window.matchMedia !== "function" ? "beside" : window.matchMedia(BESIDE_WIDTH).matches ? "beside" : window.matchMedia(SHEET_WIDTH).matches ? "sheet" : "page");
  const [mode, setMode] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const queries = [BESIDE_WIDTH, SHEET_WIDTH].map((q) => window.matchMedia(q));
    const change = (): void => setMode(read());
    for (const q of queries) q.addEventListener("change", change);
    change();
    return () => {
      for (const q of queries) q.removeEventListener("change", change);
    };
  }, []);
  return mode;
}

/** The pane's mode for the window as it is, and for the room the shell says the page has in it. */
export function usePaneMode(): PaneMode {
  const mode = useWindowMode();
  const roomy = useContext(PaneRoom);
  if (mode === "page" || roomy === null) return mode;
  return roomy ? "beside" : "sheet";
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
 * The bar, the list and the pane are the same elements at every width, so a
 * window crossing one keeps what is typed in them, its caret and the focus;
 * but for the list under a phone's page, which is not drawn: a window crossing
 * 640 px with a pane open keeps the pane's, and makes the bar and list anew.
 */
export function ListLayout({ bar, filter, pane, mode: given, className, children }: ListLayoutProps): ReactElement {
  const fromWindow = usePaneMode();
  const mode = given ?? fromWindow;
  const open = pane !== undefined && pane !== null && pane !== false;
  const push = usePagePush(mode === "page", open, pane);
  const shift = usePaneShift(mode === "beside", open, pane);
  const stay = usePaneStay(open, mode === "sheet", pane);
  const aside = useRef<HTMLDivElement>(null);
  const col = useRef<HTMLDivElement>(null);
  useRowMoves(col);
  usePaneMoves(push.root, pane);
  const page = mode === "page";
  const { stage } = push;
  const moving = page && stage !== "list" && stage !== "page";
  const room = !page ? "aside" : stage === "list" ? "none" : "over";
  const has = page ? stage === "page" : open;
  const cls = ["list-layout", `list-layout--${mode}`, has && "has-pane", moving && "is-pushing", className].filter(Boolean).join(" ");
  const root: RefCallback<HTMLDivElement> = useCallback((el) => {
    push.root.current = el;
    shift.root.current = el;
  }, []);
  return (
    <div className={cls} ref={root}>
      {(!page || stage !== "page") && (
        <div className="list-under" ref={push.under} {...(moving ? { inert: true, "aria-hidden": true } : {})}>
          {bar}
          {filter}
          <div className="list-split">
            <div className="list-col" ref={col}>{children}</div>
            {!page && <div className="list-aside" ref={aside} {...(open ? {} : { inert: true, "aria-hidden": true })} />}
          </div>
        </div>
      )}
      {room === "over" && <div className={`list-over${moving ? " is-floating" : ""}`} ref={push.over} />}
      <Seat at={room} into={() => (room === "over" ? push.over.current : aside.current)}>
        <PagePushContext.Provider value={page ? push.close : null}>
          <PaneModeContext.Provider value={mode}>
            <PaneStayContext.Provider value={stay}>{page ? push.pane : mode === "sheet" ? stay.pane : shift.pane}</PaneStayContext.Provider>
          </PaneModeContext.Provider>
        </PagePushContext.Provider>
      </Seat>
    </div>
  );
}

/** A DetailPane drawn over a page that has no `ListLayout` (the Files browser's), kept while it leaves; `over` is that it is the sheet. */
export function PaneSheet({ over, children }: { over: boolean; children: ReactNode }): ReactElement {
  const stay = usePaneStay(Boolean(children), over, children);
  return <PaneStayContext.Provider value={stay}>{stay.pane}</PaneStayContext.Provider>;
}

const DIM = { hidden: { opacity: 0 }, show: { opacity: 1 } };

export interface DetailPaneProps {
  title: string;
  /** Left out where the line under the title is the head's one thing, as the page under a phone's bar. */
  mark?: ReactNode;
  /** The line under the title. */
  sub?: ReactNode;
  /** The state, as a Pill, beside the title. */
  pill?: ReactNode;
  /** The same state as the phone's PageBar says it, while it asks for attention. */
  status?: { tone: StatusTone; word?: string; exact?: string };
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
  const page = mode === "page";
  const stay = useContext(PaneStayContext);
  const leaving = sheet && stay?.leaving === true;
  // Opened as the sheet it comes in from the side; not a window crossing to it, nor the pane that takes another's place in it.
  const [from] = useState(() => (sheet && !stay?.stood.current ? "hidden" : false));
  const at = leaving ? "hidden" : "show";
  useLayoutEffect(() => (sheet ? topGround(box.current) : undefined), [sheet]);
  useFocusTrap(box, sheet && !leaving, { onEscape: props.onClose, stays: !sheet });
  const top = usePaneTop(box, mode === "beside");
  const body = useEdgeFade<HTMLDivElement>(undefined, "y");
  const scrolls = useOverlayScroll(body);
  usePageEscape(page, props.onClose);
  // A pull from the window's edge shuts the page as its back does.
  const pushClose = useContext(PagePushContext);
  useEffect(() => {
    if (!page || !pushClose) return;
    pushClose.current = props.onClose;
    return () => {
      if (pushClose.current === props.onClose) pushClose.current = null;
    };
  }, [page, pushClose, props.onClose]);

  // As the page, its bar says the title, and the state when there is one: the head keeps the face and the line under it.
  // As the page with nothing of its own to say under the bar's title (no mark, no line), it draws no head at all, not an empty strip.
  const bare = page && !props.mark && !props.sub && !props.desc && !props.headActs && !(props.pill && !props.status);
  const head = !bare && (
    <PaneHead mark={props.mark} title={page ? "" : props.title} sub={props.sub} pill={page && props.status ? undefined : props.pill} desc={props.desc} tools={props.headActs} {...(page ? {} : { onClose: props.onClose })} />
  );
  const pane = (
    <aside
      ref={box}
      className={`list-pane list-pane--${mode}`}
      aria-label={props.title}
      {...(sheet ? { role: "dialog", "aria-modal": "true" as const } : page ? { role: "region" } : {})}
      {...(top !== null ? { style: { "--pane-top": `${top}px` } as CSSProperties } : {})}
    >
      {page && <PageBar title={props.title} back={{ label: `Back to ${props.backLabel}`, onBack: props.onClose }} {...(props.status ? { status: props.status } : {})} {...(props.menu ? { menu: props.menu } : {})} />}
      {/* As the page it is the window that scrolls. */}
      <div className="list-pane-body" ref={page ? undefined : scrolls}>
        {head}
        {props.children}
      </div>
      {!page && (props.primary || props.actions) && (
        <div className="list-pane-acts">
          {props.primary}
          {props.actions}
        </div>
      )}
      {props.danger && <div className="list-pane-danger">{props.danger}</div>}
      {page && props.primary && <div className="list-pane-bottom">{props.primary}</div>}
    </aside>
  );
  // The same boxes at every width, unstyled but for a sheet's, so a window crossing one keeps what was typed.
  return (
    <Seat at={sheet ? "body" : "here"} into={() => (sheet ? document.body : null)}>
      <Leaves here={!leaving}>
        <div className={sheet ? "list-pane-backdrop" : "list-pane-seat"} {...(sheet ? { onClick: props.onClose } : {})}>
          {sheet && <m.div ref={topGround} className="list-pane-dim" aria-hidden="true" variants={DIM} initial={from} animate={at} transition={ease} />}
          <m.div className={sheet ? "list-pane-sheet" : "list-pane-seat"} variants={fromSide} initial={from} animate={at} transition={spring} {...(sheet ? { onClick: (e) => e.stopPropagation() } : {})}>
            {pane}
          </m.div>
        </div>
      </Leaves>
    </Seat>
  );
}

/**
 * One place in the tree whose elements sit in another box, `into`'s, or here
 * without one: moved between them as `at` changes, never made again.
 */
function Seat({ at, into, children }: { at: string; into: () => HTMLElement | null; children: ReactNode }): ReactElement {
  const [box] = useState(() => {
    const el = document.createElement("div");
    el.className = "list-pane-seat";
    return el;
  });
  return (
    <>
      {/* Before the portal, so what is in it is in the document when its own effects run. */}
      <SeatPlace box={box} at={at} into={into} />
      {createPortal(children, box)}
    </>
  );
}

/** Puts the box in its place. A class, for what only one can do: take the box out of a place before React takes that place away, and what is in it with it. */
class SeatPlace extends Component<{ box: HTMLElement; at: string; into: () => HTMLElement | null }> {
  private readonly here = createRef<HTMLSpanElement>();
  override getSnapshotBeforeUpdate(prev: { at: string }): null {
    if (prev.at !== this.props.at) moveInto(document.body, this.props.box);
    return null;
  }
  override componentDidMount(): void {
    this.place();
  }
  override componentDidUpdate(prev: { at: string }): void {
    if (prev.at !== this.props.at) this.place();
  }
  override componentWillUnmount(): void {
    this.props.box.remove();
  }
  private place(): void {
    const { box, into } = this.props;
    const there = into();
    if (there) moveInto(there, box);
    else if (this.here.current?.parentElement) moveInto(this.here.current.parentElement, box, this.here.current);
  }
  override render(): ReactElement {
    return <span ref={this.here} hidden />;
  }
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
