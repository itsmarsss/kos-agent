import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { useOverlayScroll } from "@kos/kit";

import type { CalendarItem } from "../api.js";
import { itemClass, ItemTitle } from "./bits.js";
import { itemLabel, whenWords } from "./items.js";
import { allDayLane, timedPieces, type Piece } from "./layout.js";
import { ItemHover } from "./facts.js";
import { foldCount, isFold } from "./runs.js";
import { canDrag, canResize, clickRange, SNAP, sweepRange } from "./drag.js";
import { clockOf, DAY_MINUTES, dayWords, hourWords, instantOf, wallOf, type Day } from "./time.js";

/**
 * A day or a week as hours: the all-day lane over the columns, each timed
 * item where its hours are, overlapping ones side by side, and a line at
 * now. KOS's own events move by a drag (snapped to a quarter hour, across
 * days too) and grow or shrink by their foot, a task's due moves the same
 * way, and an all-day one moves across the lane's days; every drag is only
 * asked for (`onChange`), the page confirms it. A sweep down empty time, or
 * a press on it, draws a new event's block (`onCreate`); every item opens
 * on a press or Enter, which is where the keys move and change one.
 */

export const HOUR_PX = 48;
const PX_PER_MINUTE = HOUR_PX / 60;
/** How far a press may wander and still be a press, not a drag. */
const SLOP_PX = 4;
/** How long a finger rests on an item before it is picked up to move: until then, a finger's drag scrolls the grid. */
export const HOLD_MS = 450;
/** How far a finger may wander while it rests and still pick the item up. */
const HOLD_SLOP_PX = 8;

export type Change = "move" | "resize";

/** A sweep over empty time, from where it was pressed to where the pointer is, in minutes of the day. */
interface Sweep {
  day: Day;
  pressed: number;
  now: number;
  y0: number;
  moved: boolean;
}

/** An all-day bar dragged across the lane's days. */
interface BarDrag {
  item: CalendarItem;
  x0: number;
  days: number;
  moved: boolean;
}

/** A schedule's run is drawn as a mark at the time it ran, not a block as long as it took. */
const isRun = (item: CalendarItem): boolean => item.source === "cron";

interface Drag {
  piece: Piece<CalendarItem>;
  mode: Change;
  x0: number;
  y0: number;
  dayIndex: number;
  /** Days and minutes the item has moved (its start) or grown (its end, minutes only) so far. */
  days: number;
  minutes: number;
  moved: boolean;
}

export function TimeGrid({
  days,
  items,
  zone,
  now,
  onOpen,
  onCreate,
  ghost = null,
  onDay,
  onChange,
}: {
  days: readonly Day[];
  items: readonly CalendarItem[];
  zone: string;
  now: number;
  onOpen: (item: CalendarItem) => void;
  /** A sweep down empty time, or a press on it: a new event from `from` to `to` minutes, its block drawn at `at`. */
  onCreate: (day: Day, from: number, to: number, at: { left: number; top: number; right: number; bottom: number }) => void;
  /** The new event's block while its popover is open: drawn until it is saved or dropped. */
  ghost?: { day: Day; from: number; to: number } | null;
  /** A day's head pressed: that day alone. */
  onDay: (day: Day) => void;
  /** A drag let go: the item moved, or its end moved, by `delta` minutes. */
  onChange: (item: CalendarItem, mode: Change, delta: number) => void;
}): ReactElement {
  const pieces = useMemo(() => timedPieces(items, days, zone, isRun), [items, days, zone]);
  const bars = useMemo(() => allDayLane(items, days), [items, days]);
  const lanes = bars.reduce((n, b) => Math.max(n, b.row + 1), 0);
  const today = wallOf(now, zone);
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useRef<HTMLDivElement>(null);
  useOverlayScroll(scroller);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragging = useRef<Drag | null>(null);
  const [sweep, setSweep] = useState<Sweep | null>(null);
  const [barDrag, setBarDrag] = useState<BarDrag | null>(null);
  const lane = useRef<HTMLDivElement>(null);
  // A press that ended a drag is not also a click that opens the item.
  const dragged = useRef(false);
  /** A finger resting on an item, not yet holding it: a move past the slop is a scroll, and lets it go. */
  const resting = useRef<{ timer: number; x0: number; y0: number } | null>(null);
  const stopResting = (): void => {
    if (resting.current) window.clearTimeout(resting.current.timer);
    resting.current = null;
  };
  /** The item a finger holds: only its moves are kept from scrolling the grid, and only while it is held. */
  const holding = useRef<HTMLElement | null>(null);
  const stopScroll = (e: TouchEvent): void => e.preventDefault();
  const letGo = (): void => {
    holding.current?.removeEventListener("touchmove", stopScroll);
    holding.current = null;
  };
  useEffect(
    () => () => {
      stopResting();
      letGo();
    },
    [],
  );

  // Opened at the working day, or an hour and a half before now when today is shown.
  const shownToday = days.includes(today.day);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const hour = shownToday ? today.minutes / 60 - 1.5 : 7;
    el.scrollTop = Math.max(0, hour * HOUR_PX);
    // Only when the days change: a tick of the clock does not scroll the grid back.
  }, [days.join(",")]);

  const start = (e: ReactPointerEvent<HTMLElement>, piece: Piece<CalendarItem>, mode: Change): void => {
    // A new press, on any item: whatever the last one held back (its click, after a drag or a hold) is spent.
    dragged.current = false;
    if (e.button !== 0 || !(mode === "move" ? canDrag(piece.item) : canResize(piece.item))) return;
    e.stopPropagation();
    const held: Drag = { piece, mode, x0: e.clientX, y0: e.clientY, dayIndex: days.indexOf(piece.day), days: 0, minutes: 0, moved: false };
    if (e.pointerType !== "touch") {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragging.current = held;
      return;
    }
    // A finger picks the item up only by resting on it; one that sets off at once is scrolling the grid.
    stopResting();
    const target = e.currentTarget;
    const pointer = e.pointerId;
    const timer = window.setTimeout(() => {
      resting.current = null;
      if (target.isConnected) target.setPointerCapture(pointer);
      // Held: the grid holds still under it as it moves.
      letGo();
      target.addEventListener("touchmove", stopScroll, { passive: false });
      holding.current = target;
      dragging.current = held;
      // Lifted where it is, before it moves: the finger sees it is held. Let go there, it opens nothing.
      dragged.current = true;
      setDrag(held);
    }, HOLD_MS);
    resting.current = { timer, x0: e.clientX, y0: e.clientY };
  };
  const move = (e: ReactPointerEvent<HTMLElement>): void => {
    const r = resting.current;
    if (r && Math.hypot(e.clientX - r.x0, e.clientY - r.y0) > HOLD_SLOP_PX) stopResting();
    const d = dragging.current;
    const cols = columns.current;
    if (!d || !cols) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.abs(dx) < SLOP_PX && Math.abs(dy) < SLOP_PX) return;
    const width = cols.getBoundingClientRect().width / days.length;
    const dayShift = d.mode === "move" ? Math.max(-d.dayIndex, Math.min(days.length - 1 - d.dayIndex, Math.round(dx / width))) : 0;
    let minutes = Math.round(dy / PX_PER_MINUTE / SNAP) * SNAP;
    // A piece is never dragged off its day's top or bottom, nor shrunk past a quarter hour.
    if (d.mode === "move") minutes = Math.max(-d.piece.top, Math.min(DAY_MINUTES - Math.max(d.piece.bottom, d.piece.top + SNAP), minutes));
    else minutes = Math.max(d.piece.top + SNAP - d.piece.bottom, Math.min(DAY_MINUTES - d.piece.bottom, minutes));
    const next = { ...d, days: dayShift, minutes, moved: true };
    dragging.current = next;
    setDrag(next);
  };
  // A cancel (a touch that scrolls, say) has no place to end at: nothing moves.
  const cancel = (): void => {
    stopResting();
    letGo();
    dragging.current = null;
    setDrag(null);
  };
  // Ended where it is let go, not only where the last move said.
  const end = (e: ReactPointerEvent<HTMLElement>): void => {
    stopResting();
    letGo();
    move(e);
    const d = dragging.current;
    dragging.current = null;
    setDrag(null);
    if (!d?.moved) return;
    dragged.current = true;
    const delta = d.days * DAY_MINUTES + d.minutes;
    if (delta !== 0) onChange(d.piece.item, d.mode, delta);
  };

  // A sweep over empty time: pressed, dragged down (or up) in quarter hours, let go. A touch scrolls instead.
  const minuteAt = (e: ReactPointerEvent<HTMLElement>): number => (e.clientY - e.currentTarget.getBoundingClientRect().top) / PX_PER_MINUTE;
  const sweepStart = (e: ReactPointerEvent<HTMLDivElement>, day: Day): void => {
    if (e.target !== e.currentTarget || e.button !== 0 || e.pointerType === "touch") return;
    // Not a text selection: the press is the sweep's.
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = minuteAt(e);
    setSweep({ day, pressed: at, now: at, y0: e.clientY, moved: false });
  };
  const sweptTo = (s: Sweep, e: ReactPointerEvent<HTMLDivElement>): Sweep => ({ ...s, now: minuteAt(e), moved: s.moved || Math.abs(e.clientY - s.y0) >= SLOP_PX });
  const sweepMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (sweep) setSweep(sweptTo(sweep, e));
  };
  // Ended where it is let go: a move React has not drawn yet when the release comes is not lost.
  const sweepEnd = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!sweep) return;
    const last = sweptTo(sweep, e);
    const { from, to } = last.moved ? sweepRange(last.pressed, last.now) : clickRange(last.pressed);
    setSweep(null);
    const col = e.currentTarget.getBoundingClientRect();
    onCreate(last.day, from, to, { left: col.left, right: col.right, top: col.top + from * PX_PER_MINUTE, bottom: col.top + to * PX_PER_MINUTE });
  };
  // A touch has no sweep: a tap on empty time is the press that makes an hour's block.
  const tap = (e: ReactMouseEvent<HTMLDivElement>, day: Day): void => {
    if (e.target !== e.currentTarget || sweep || (e.nativeEvent as PointerEvent).pointerType !== "touch") return;
    const col = e.currentTarget.getBoundingClientRect();
    const { from, to } = clickRange((e.clientY - col.top) / PX_PER_MINUTE);
    onCreate(day, from, to, { left: col.left, right: col.right, top: col.top + from * PX_PER_MINUTE, bottom: col.top + to * PX_PER_MINUTE });
  };
  const swept = sweep ? (sweep.moved ? sweepRange(sweep.pressed, sweep.now) : null) : null;
  const shownGhost = sweep && swept ? { day: sweep.day, ...swept } : ghost;

  // An all-day bar dragged along the lane, a day per column crossed.
  const barStart = (e: ReactPointerEvent<HTMLElement>, item: CalendarItem): void => {
    dragged.current = false;
    if (e.button !== 0 || !canDrag(item)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setBarDrag({ item, x0: e.clientX, days: 0, moved: false });
  };
  const barTo = (d: BarDrag, e: ReactPointerEvent<HTMLElement>): BarDrag => {
    const width = (lane.current?.getBoundingClientRect().width ?? 0) / days.length;
    const dx = e.clientX - d.x0;
    if (!width || (!d.moved && Math.abs(dx) < SLOP_PX)) return d;
    return { ...d, days: Math.round(dx / width), moved: true };
  };
  const barMove = (e: ReactPointerEvent<HTMLElement>): void => {
    if (barDrag) setBarDrag(barTo(barDrag, e));
  };
  // Ended where it is let go, as a sweep is.
  const barEnd = (e: ReactPointerEvent<HTMLElement>): void => {
    const d = barDrag && barTo(barDrag, e);
    setBarDrag(null);
    if (!d?.moved) return;
    dragged.current = true;
    if (d.days !== 0) onChange(d.item, "move", d.days * DAY_MINUTES);
  };

  const hours = Array.from({ length: 24 }, (_, h) => h);
  return (
    <div className="cal-grid" style={{ "--cal-days": days.length } as CSSProperties}>
      <div className="cal-grid-head" aria-hidden={false}>
        <span className="cal-gutter" />
        {days.map((day) => (
          <button key={day} type="button" className={`cal-dayhead${day === today.day ? " is-today" : ""}`} onClick={() => onDay(day)} aria-label={`${dayWords(day, "long")}${day === today.day ? ", today" : ""}`}>
            <span className="cal-dayhead-name">{dayWords(day, "weekday")}</span>
            <span className="cal-dayhead-num">{dayWords(day, "number")}</span>
          </button>
        ))}
      </div>
      <div className="cal-allday">
        <span className="cal-gutter cal-allday-label">All day</span>
        <div className="cal-allday-bars" ref={lane} style={{ gridTemplateRows: `repeat(${Math.max(1, lanes)}, auto)` }}>
          {bars.map((bar) => {
            const shift = barDrag?.item.id === bar.item.id ? barDrag.days : 0;
            const col = Math.max(0, Math.min(days.length - bar.span, bar.col + shift));
            return (
              <ItemHover key={bar.item.id} item={bar.item} zone={zone} clear=".cal-allday">
                <button
                  type="button"
                  className={`${itemClass(bar.item)} cal-bar${bar.fromBefore ? " is-from-before" : ""}${bar.goesOn ? " is-going-on" : ""}${canDrag(bar.item) ? " is-editable" : ""}${shift ? " is-dragging" : ""}`}
                  style={{ gridColumn: `${col + 1} / span ${bar.span}`, gridRow: bar.row + 1 }}
                  aria-label={itemLabel(bar.item, zone)}
                  onPointerDown={(e) => barStart(e, bar.item)}
                  onPointerMove={barMove}
                  onPointerUp={barEnd}
                  onPointerCancel={() => setBarDrag(null)}
                  onClick={() => {
                    if (dragged.current) {
                      dragged.current = false;
                      return;
                    }
                    onOpen(bar.item);
                  }}
                >
                  <ItemTitle item={bar.item} />
                  {isFold(bar.item) && <span className="cal-count">{foldCount(bar.item)}</span>}
                </button>
              </ItemHover>
            );
          })}
        </div>
      </div>
      <div className="cal-grid-scroll" ref={scroller}>
        <div className="cal-grid-body" style={{ height: 24 * HOUR_PX }}>
          <div className="cal-hours" aria-hidden="true">
            {hours.map((h) => (
              <span key={h} className="cal-hour" style={{ top: h * HOUR_PX }}>
                {h === 0 ? "" : hourWords(h)}
              </span>
            ))}
          </div>
          <div className="cal-cols" ref={columns}>
            {days.map((day, index) => (
              <div
                key={day}
                className={`cal-col${day === today.day ? " is-today" : ""}`}
                role="group"
                aria-label={dayWords(day, "long")}
                onPointerDown={(e) => sweepStart(e, day)}
                onPointerMove={sweepMove}
                onPointerUp={sweepEnd}
                onPointerCancel={() => setSweep(null)}
                onClick={(e) => tap(e, day)}
              >
                {shownGhost?.day === day && (
                  <span className="cal-ghost" style={{ top: shownGhost.from * PX_PER_MINUTE, height: (shownGhost.to - shownGhost.from) * PX_PER_MINUTE }} aria-hidden="true">
                    {clockOf(instantOf(day, shownGhost.from, zone), zone)} to {clockOf(instantOf(day, shownGhost.to, zone), zone)}
                  </span>
                )}
                {(pieces.get(day) ?? []).map((piece) => {
                  const shift = drag && drag.piece.item.id === piece.item.id ? drag : null;
                  const isOrigin = shift && shift.piece === piece;
                  // The piece being dragged is drawn where it would land; its other days' pieces wait.
                  const top = isOrigin && shift.mode === "move" ? piece.top + shift.minutes : piece.top;
                  const bottom = isOrigin ? piece.bottom + shift.minutes : piece.bottom;
                  const dayShift = isOrigin ? shift.days : 0;
                  const height = Math.max(bottom - top, 0) * PX_PER_MINUTE;
                  const style: CSSProperties = {
                    top: top * PX_PER_MINUTE,
                    height: Math.max(height, 20),
                    left: `calc(${(piece.col / piece.cols) * 100}% + ${dayShift * 100}%)`,
                    width: `calc(${100 / piece.cols}% - 2px)`,
                  };
                  const short = height < 36;
                  return (
                    <ItemHover key={`${piece.item.id}@${index}`} item={piece.item} zone={zone}>
                      <button
                        type="button"
                        className={`${itemClass(piece.item)} cal-block${short ? " is-short" : ""}${piece.item.end === null || isRun(piece.item) ? " is-moment" : ""}${isRun(piece.item) ? " is-run" : ""}${canDrag(piece.item) ? " is-editable" : ""}${isOrigin ? " is-dragging" : ""}`}
                        style={style}
                        aria-label={itemLabel(piece.item, zone)}
                        onPointerDown={(e) => start(e, piece, "move")}
                        onPointerMove={move}
                        onPointerUp={end}
                        onPointerCancel={cancel}
                        onClick={() => {
                          if (dragged.current) {
                            dragged.current = false;
                            return;
                          }
                          onOpen(piece.item);
                        }}
                      >
                        <ItemTitle item={piece.item} />
                        {!short && <span className="cal-item-when">{whenWords(piece.item, zone)}</span>}
                        {canResize(piece.item) && !piece.goesOn && (
                          <span className="cal-block-grow" aria-hidden="true" onPointerDown={(e) => start(e, piece, "resize")} />
                        )}
                      </button>
                    </ItemHover>
                  );
                })}
                {day === today.day && <span className="cal-now" style={{ top: today.minutes * PX_PER_MINUTE }} aria-hidden="true" />}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
