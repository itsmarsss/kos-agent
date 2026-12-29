import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useOpenRow, type OpenRow } from "@kos/kit";
import { dayWords } from "@kos/shared";

import { api, type DecidedAction, type DecidedStatus, type InboxData } from "../api.js";

/**
 * What the Inbox has already settled: the latest few by the day, older ones a
 * page at a time, by outcome and by words, and the one a link points at. No
 * width, pane or element of the page: InboxDecided draws it.
 */

/** Rows shown before any "Load older". */
export const DECIDED_FIRST = 5;
/** Rows each "Load older" adds. */
export const DECIDED_PAGE = 25;
/** The most rows the server sends in one read; a first page is asked for with one more than it shows. */
const SERVER_MAX = 500;

export type DecidedFilter = "all" | DecidedStatus;

const FILTERS: { id: DecidedFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "approved", label: "Approved" },
  { id: "denied", label: "Denied" },
  { id: "expired", label: "Lapsed" },
];

/** The words a search is held to, a moment after the last key. */
function useSettled(value: string, ms = 250): string {
  const [settled, setSettled] = useState(value.trim());
  useEffect(() => {
    const t = setTimeout(() => setSettled(value.trim()), value.trim() ? ms : 0);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

export const decidedKey = (id: number): string => `decided:${id}`;
export const whenOf = (a: DecidedAction): number => a.decidedAt ?? a.requestedAt;

type Counts = Record<DecidedStatus, number>;

/** The first page, one row more than it shows, and how many of each: as Decided opens. */
export interface DecidedFirst {
  key: string;
  rows: DecidedAction[];
  counts: Counts;
}
const markOf = (mark: InboxData["decided"] | undefined): string => (mark ? `${mark.total}:${mark.latest ?? ""}` : "");

/**
 * Decided's first page, read while what waits is shown and the browser has
 * nothing to do, so a finger turning to it finds it drawn. Kept by the page,
 * for as long as nothing more is decided.
 */
export function useDecidedAhead(waiting: boolean, mark: InboxData["decided"] | undefined): DecidedFirst | null {
  const [first, setFirst] = useState<DecidedFirst | null>(null);
  const key = markOf(mark);
  useEffect(() => {
    if (!waiting || key === "") return;
    let left = false;
    const read = (): void =>
      void Promise.all([api.approvalHistory({ limit: DECIDED_FIRST + 1 }), api.approvalCounts()])
        .then(([rows, counts]) => {
          if (!left) setFirst({ key, rows, counts });
        })
        // Decided reads for itself as it opens.
        .catch(() => undefined);
    const idle = typeof requestIdleCallback === "function";
    const at = idle ? requestIdleCallback(read, { timeout: 2000 }) : window.setTimeout(read, 500);
    return () => {
      left = true;
      if (idle) cancelIdleCallback(at);
      else clearTimeout(at);
    };
  }, [waiting, key]);
  return first?.key === key ? first : null;
}

/** The rows by the day they were decided on, in the order they came. */
function byDay(rows: readonly DecidedAction[]): { day: string; rows: DecidedAction[] }[] {
  const groups: { day: string; rows: DecidedAction[] }[] = [];
  for (const a of rows) {
    const day = dayWords(whenOf(a));
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.rows.push(a);
    else groups.push({ day, rows: [a] });
  }
  return groups;
}

export interface DecidedModel extends OpenRow {
  filter: DecidedFilter;
  choose: (f: DecidedFilter) => void;
  /** The outcomes there is something of, and how many: while words are matched, the chosen one's are those here, and whether there are more. */
  outcomes: { id: DecidedFilter; label: string; count: number; more: boolean }[];
  /** The words the list is held to now. */
  words: string;
  /** The first page is in: until then the list is being read, not empty. */
  read: boolean;
  days: { day: string; rows: DecidedAction[] }[];
  ids: string[];
  find: (key: string) => DecidedAction | undefined;
  /** A row read on its own for a link, not among those loaded. */
  isLinked: (a: DecidedAction) => boolean;
  /** A link to an ask there is no record of. */
  missing: number | null;
  older: { more: boolean; loading: boolean; load: () => void };
  /** Back to the first few; none while no more than those are here. */
  fewer: (() => void) | undefined;
}

export function useDecidedModel({ query, mark, ahead, highlight }: { query: string; mark?: InboxData["decided"] | undefined; ahead?: DecidedFirst | null; highlight?: number | undefined }): DecidedModel {
  const [filter, setFilter] = useState<DecidedFilter>("all");
  const q = useSettled(query);
  const [rows, setRows] = useState<DecidedAction[]>(() => ahead?.rows.slice(0, DECIDED_FIRST) ?? []);
  const [more, setMore] = useState(() => (ahead?.rows.length ?? 0) > DECIDED_FIRST);
  const [counts, setCounts] = useState<Counts | null>(ahead?.counts ?? null);
  /** The ask a link points at, read on its own when it is not among the rows loaded. */
  const [linked, setLinked] = useState<DecidedAction | null>(null);
  /** A link to an ask there is no record of. */
  const [missing, setMissing] = useState<number | null>(null);
  const at = useOpenRow();
  const { setShown, setCurrent } = at;
  /** How many rows the owner has paged to, kept when the list is read again. */
  const wanted = useRef(DECIDED_FIRST);
  const markKey = markOf(mark);

  // One more than asked for, so a page knows whether there is another after it.
  const page = useCallback(
    (limit: number, after?: DecidedAction) =>
      api.approvalHistory({
        limit: limit + 1,
        ...(after?.decidedAt != null ? { before: { decidedAt: after.decidedAt, id: after.id } } : {}),
        ...(filter !== "all" ? { status: filter } : {}),
        ...(q ? { q } : {}),
      }),
    [filter, q],
  );

  /**
   * Which read of the list is current. Reading it again (a filter, a search,
   * something newly decided) makes an older page still on its way stale, so
   * it is dropped rather than appended to a list it no longer belongs to.
   */
  const reading = useRef(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Until the first page is in, the list is being read, not empty.
  const [pageRead, setPageRead] = useState(ahead != null);

  // A new search starts from the first page, not however far the last one was paged.
  useEffect(() => {
    wanted.current = DECIDED_FIRST;
  }, [q]);

  // The first pages, again whenever something new is decided, the filter changes or the search does.
  useEffect(() => {
    const read = ++reading.current;
    setLoadingOlder(false);
    void page(wanted.current)
      .then((got) => {
        if (read !== reading.current) return;
        setRows(got.slice(0, wanted.current));
        setMore(got.length > wanted.current);
        setPageRead(true);
      })
      .catch(() => undefined);
  }, [page, markKey]);

  useEffect(() => {
    let cancelled = false;
    void api
      .approvalCounts()
      .then((c) => {
        if (!cancelled) setCounts(c);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [markKey]);

  // A link to a decided ask: clear the filter, read it if it is not here, open it. Once per ask linked to.
  const applied = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (highlight === undefined || applied.current === highlight) return;
    applied.current = highlight;
    setFilter("all");
    setMissing(null);
    setShown(decidedKey(highlight));
    setCurrent(decidedKey(highlight));
    void api
      .approval(highlight)
      .then((a) => {
        if (applied.current === highlight && a.status !== "pending") setLinked(a);
      })
      .catch(() => {
        if (applied.current === highlight) setMissing(highlight);
      });
  }, [highlight]);

  const loadOlder = (): void => {
    if (loadingOlder) return;
    // Pages go on from the last row with a decision time; one without (a row from before) cannot be a cursor.
    const last = [...rows].reverse().find((r) => r.decidedAt != null);
    if (!last) {
      setMore(false);
      return;
    }
    const read = reading.current;
    setLoadingOlder(true);
    void page(DECIDED_PAGE, last)
      .then((got) => {
        if (read !== reading.current) return;
        const seen = new Set(rows.map((r) => r.id));
        const fresh = got.slice(0, DECIDED_PAGE).filter((r) => !seen.has(r.id));
        wanted.current = Math.min(rows.length + fresh.length, SERVER_MAX - 1);
        setRows((r) => [...r, ...fresh]);
        setMore(got.length > DECIDED_PAGE);
      })
      .catch(() => undefined)
      .finally(() => {
        if (read === reading.current) setLoadingOlder(false);
      });
  };
  const showFewer = (): void => {
    wanted.current = DECIDED_FIRST;
    setRows((r) => r.slice(0, DECIDED_FIRST));
    setMore(true);
  };

  const total = counts ? counts.approved + counts.denied + counts.expired : (mark?.total ?? rows.length);
  // The linked ask heads the list while nothing is filtered; once the owner filters, the list is theirs.
  const listed = useMemo(() => (!linked || filter !== "all" || q || rows.some((r) => r.id === linked.id) ? rows : [linked, ...rows]), [rows, linked, filter, q]);
  const ids = useMemo(() => listed.map((a) => decidedKey(a.id)), [listed]);
  const find = (key: string): DecidedAction | undefined => listed.find((a) => decidedKey(a.id) === key) ?? (linked && decidedKey(linked.id) === key ? linked : undefined);

  const countOf = (f: DecidedFilter): number => (f === "all" ? total : (counts?.[f] ?? 0));
  const choose = (f: DecidedFilter): void => {
    setFilter(f);
    wanted.current = DECIDED_FIRST;
  };

  return {
    ...at,
    filter,
    choose,
    outcomes: FILTERS.filter((f) => f.id === "all" || f.id === filter || countOf(f.id) > 0).map((f) => ({ ...f, ...(q && f.id === filter ? { count: rows.length, more } : { count: countOf(f.id), more: false }) })),
    words: q,
    read: pageRead,
    days: byDay(listed),
    ids,
    find,
    isLinked: (a) => a.id === linked?.id && !rows.some((r) => r.id === a.id),
    missing,
    older: { more, loading: loadingOlder, load: loadOlder },
    fewer: rows.length > DECIDED_FIRST ? showFewer : undefined,
  };
}
