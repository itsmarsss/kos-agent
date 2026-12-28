import { addDays, DAY_MINUTES, daysBetween, endsAtMidnight, wallOf, type Dated, type Day } from "@kos/shared/calendar";

/**
 * Where each item goes on the grids: a timed item cut into a piece per day
 * it touches, pieces that overlap set side by side, and all-day items
 * stacked in rows across the days they cover. Pure, so it is tested apart
 * from the page.
 */

/** The least height a piece takes on the grid, in minutes: a moment (a run, a reminder) is a line tall, and lays out as one. */
export const MIN_MINUTES = 20;

export interface Piece<T> {
  item: T;
  day: Day;
  /** Minutes into the day it is drawn from and to. */
  top: number;
  bottom: number;
  /** Its column among those it overlaps, and how many there are. */
  col: number;
  cols: number;
  /** It began on an earlier day, or goes on past this one. */
  fromBefore: boolean;
  goesOn: boolean;
}

/**
 * The pieces of timed items on each of `days`, in the owner's zone. An item
 * `asMoment` says is one is drawn at its start alone, whatever its end (a
 * schedule's run: when it ran, not how long).
 */
export function timedPieces<T extends Dated>(items: readonly T[], days: readonly Day[], zone: string, asMoment: (item: T) => boolean = () => false): Map<Day, Piece<T>[]> {
  const byDay = new Map<Day, Piece<T>[]>(days.map((d) => [d, []]));
  for (const item of items) {
    if (item.allDay) continue;
    const startMs = Date.parse(item.start);
    const endMs = item.end && !asMoment(item) ? Date.parse(item.end) : startMs;
    const s = wallOf(startMs, zone);
    const e = wallOf(endMs, zone);
    const atMidnight = endsAtMidnight(s.day, e);
    const lastDay = atMidnight ? addDays(e.day, -1) : e.day;
    const span = Math.max(0, daysBetween(s.day, lastDay));
    for (let i = 0; i <= span; i += 1) {
      const day = addDays(s.day, i);
      const pieces = byDay.get(day);
      if (!pieces) continue;
      const top = i === 0 ? s.minutes : 0;
      const bottom = i < span || atMidnight ? DAY_MINUTES : e.minutes;
      pieces.push({ item, day, top, bottom: Math.max(top, bottom), col: 0, cols: 1, fromBefore: i > 0, goesOn: i < span });
    }
  }
  for (const pieces of byDay.values()) layoutColumns(pieces);
  return byDay;
}

/**
 * Overlapping pieces side by side: each group of pieces that overlap one
 * another, directly or through a chain, shares its width between as many
 * columns as it needs at its busiest, and each piece takes the first column
 * free at its top. Sorted in place by top.
 */
export function layoutColumns<T>(pieces: Piece<T>[]): Piece<T>[] {
  const reach = (p: Piece<T>): number => Math.max(p.bottom, p.top + MIN_MINUTES);
  pieces.sort((a, b) => a.top - b.top || reach(b) - reach(a));
  let group: Piece<T>[] = [];
  let ends: number[] = [];
  let groupEnd = -1;
  const close = (): void => {
    for (const p of group) p.cols = ends.length;
    group = [];
    ends = [];
  };
  for (const p of pieces) {
    if (p.top >= groupEnd) close();
    let col = ends.findIndex((end) => end <= p.top);
    if (col < 0) {
      col = ends.length;
      ends.push(0);
    }
    ends[col] = reach(p);
    p.col = col;
    group.push(p);
    groupEnd = Math.max(groupEnd, reach(p));
  }
  close();
  return pieces;
}

export interface LaneBar<T> {
  item: T;
  /** The first column it covers among the days shown, how many, and its row. */
  col: number;
  span: number;
  row: number;
  fromBefore: boolean;
  goesOn: boolean;
}

/** All-day items as bars over the days shown, each in the first row free across its days. */
export function allDayLane<T extends Dated>(items: readonly T[], days: readonly Day[]): LaneBar<T>[] {
  if (days.length === 0) return [];
  const first = days[0]!;
  const bars: LaneBar<T>[] = [];
  const rows: number[][] = [];
  const spans = items
    .filter((i) => i.allDay && i.date)
    .map((item) => {
      const start = daysBetween(first, item.date!);
      const end = daysBetween(first, item.endDate ?? addDays(item.date!, 1));
      return { item, start, end: Math.max(end, start + 1) };
    })
    .filter((s) => s.end > 0 && s.start < days.length)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  for (const s of spans) {
    const col = Math.max(0, s.start);
    const last = Math.min(days.length, s.end);
    let row = rows.findIndex((used) => used.slice(col, last).every((u) => !u));
    if (row < 0) {
      row = rows.length;
      rows.push(Array<number>(days.length).fill(0));
    }
    for (let c = col; c < last; c += 1) rows[row]![c] = 1;
    bars.push({ item: s.item, col, span: last - col, row, fromBefore: s.start < 0, goesOn: s.end > days.length });
  }
  return bars;
}
