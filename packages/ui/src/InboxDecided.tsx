import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";

import { AUTO_DECIDER, dayWords, decidedWords, momentWords, toolWords } from "@kos/shared";
import { Count, DetailPane, EmptyState, Facts, FilterBar, ListLayout, PaneSection, Row, RowGroup, RowsLoading, StatusPill, Tag, useListKeys, usePaneMode, When, type ChipOption, type SubPages } from "@kos/kit";

import { api, type DecidedAction, type DecidedStatus, type InboxData } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { capWords } from "./blobstate.js";
import { askMark } from "./InboxPanes.js";

/**
 * What the Inbox has already settled, on the same rows as what waits, so a
 * link to an old ask lands. History is quiet: the latest few, a day at a
 * time, older ones a page at a time, read again only when something new
 * was decided. A row opens its facts in the pane.
 */

/** Rows shown before any "Load older". */
export const DECIDED_FIRST = 5;
/** Rows each "Load older" adds. */
export const DECIDED_PAGE = 25;
/** The most rows the server sends in one read; a first page is asked for with one more than it shows. */
const SERVER_MAX = 500;

type Filter = "all" | DecidedStatus;

const FILTERS: { id: Filter; label: string }[] = [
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

const decidedKey = (id: number): string => `decided:${id}`;
const whenOf = (a: DecidedAction): number => a.decidedAt ?? a.requestedAt;
const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/** How it was decided and where, without when: the row's time says that. */
export function outcomeWords(a: DecidedAction): string {
  if (a.decidedBy === AUTO_DECIDER) return "by Auto mode";
  return lowerFirst(decidedWords({ status: a.status, decidedVia: a.decidedVia ?? null, decidedAt: null, requestedAt: a.requestedAt }));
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

export interface InboxDecidedProps {
  /** The Inbox's bar, whose search this list is searched by. */
  bar: ReactNode;
  /** Waiting and Decided, first in the filter row. */
  pages: SubPages;
  query: string;
  /** How many were decided and the latest: the list is read again only when this changes. */
  mark?: InboxData["decided"];
  /** An approval a link pointed at: shown and opened. */
  highlight?: number;
  onOpenChat: (id: string) => void;
}

export function InboxDecided({ bar, pages, query, mark, highlight, onOpenChat }: InboxDecidedProps): ReactElement {
  const [filter, setFilter] = useState<Filter>("all");
  const q = useSettled(query);
  const [rows, setRows] = useState<DecidedAction[]>([]);
  const [more, setMore] = useState(false);
  const [counts, setCounts] = useState<Record<DecidedStatus, number> | null>(null);
  /** The ask a link points at, read on its own when it is not among the rows loaded. */
  const [linked, setLinked] = useState<DecidedAction | null>(null);
  /** A link to an ask there is no record of. */
  const [missing, setMissing] = useState<number | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const mode = usePaneMode();
  /** How many rows the owner has paged to, kept when the list is read again. */
  const wanted = useRef(DECIDED_FIRST);
  const markKey = mark ? `${mark.total}:${mark.latest ?? ""}` : "";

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
  const [pageRead, setPageRead] = useState(false);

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
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);
  const open = shown === null ? undefined : (listed.find((a) => decidedKey(a.id) === shown) ?? (linked && decidedKey(linked.id) === shown ? linked : undefined));

  const focusFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(focusFrame.current), []);
  const focusRow = useCallback((id: string | null): void => {
    cancelAnimationFrame(focusFrame.current);
    focusFrame.current = requestAnimationFrame(() => {
      const box = list.current;
      const row = [...(box?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].find((el) => el.dataset.rowId === id)?.querySelector<HTMLElement>("[data-row-main]");
      (row ?? box?.querySelector<HTMLElement>("[data-row-main][tabindex='0']") ?? box)?.focus();
    });
  }, []);
  const openRow = useCallback((key: string): void => {
    setCurrent(key);
    setShown(key);
  }, []);
  const close = useCallback((): void => {
    if (shown !== null) {
      setCurrent(shown);
      if (mode !== "page") focusRow(shown);
    }
    setShown(null);
  }, [shown, focusRow, mode]);
  useBackCloses(open !== undefined && mode !== "beside", close);

  // A linked row is scrolled to once it is drawn, which may be a page or a read after the link came.
  const scrolledTo = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (highlight === undefined || scrolledTo.current === highlight) return;
    const row = list.current?.querySelector(`[data-row-id="${decidedKey(highlight)}"]`);
    if (!row) return;
    scrolledTo.current = highlight;
    row.scrollIntoView({ block: "center" });
  }, [highlight, listed]);

  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: !(mode === "page" && open),
    onOpen: openRow,
    onPreview: (key) => (shown === key ? close() : openRow(key)),
    onEscape: () => {
      if (shown === null) return false;
      close();
      return true;
    },
    verbs: {
      o: (key) => {
        const chat = listed.find((a) => decidedKey(a.id) === key)?.conversationId;
        if (chat) onOpenChat(chat);
      },
    },
  });

  const countOf = (f: Filter): number => (f === "all" ? total : (counts?.[f] ?? 0));
  // With words to match, the total is not known: how many are here, and whether there are more.
  const chips: ChipOption<Filter>[] = FILTERS.filter((f) => f.id === "all" || f.id === filter || countOf(f.id) > 0).map((f) => [f.id, <>{f.label} {q && f.id === filter ? <Count n={rows.length} more={more} /> : <Count n={countOf(f.id)} />}</>] as const);
  const choose = (f: Filter): void => {
    setFilter(f);
    wanted.current = DECIDED_FIRST;
  };

  return (
    <ListLayout bar={bar} filter={<FilterBar pages={pages} chips={{ options: chips, value: filter, onChange: choose, label: "Outcome" }} />} mode={mode} pane={open && <DecidedPane key={open.id} a={open} onClose={close} onOpenChat={onOpenChat} />}>
      <div ref={list} className="inbox-rows" tabIndex={-1}>
        {missing !== null && <p className="hint inbox-missing">No ask #{missing}.</p>}
        {!pageRead && listed.length === 0 && <RowsLoading label="What was decided" />}
        {pageRead && listed.length === 0 && (filter === "all" && !q ? <EmptyState title="Nothing decided yet.">Every approval you or KOS settle is kept here, with where it was decided.</EmptyState> : <EmptyState query={{ noun: "decisions", words: q, onClear: () => choose("all") }} />)}
        {byDay(listed).map((g) => (
          // No count by the day: only the rows loaded are known here, not the day's.
          <RowGroup key={g.day} title={g.day}>
            {g.rows.map((a) => (
              <DecidedRow key={a.id} a={a} linked={a.id === linked?.id && !rows.some((r) => r.id === a.id)} open={decidedKey(a.id) === shown} current={decidedKey(a.id) === keyAt} onOpen={openRow} onFocus={setCurrent} />
            ))}
          </RowGroup>
        ))}
        {(more || rows.length > DECIDED_FIRST) && (
          <div className="inbox-more">
            {more && (
              <button type="button" className="btn btn--sm btn--ghost" disabled={loadingOlder} aria-busy={loadingOlder} onClick={loadOlder}>
                {loadingOlder ? "Loading…" : "Load older"}
              </button>
            )}
            {rows.length > DECIDED_FIRST && (
              <button type="button" className="btn btn--sm btn--ghost" onClick={showFewer}>
                Show fewer
              </button>
            )}
          </div>
        )}
      </div>
    </ListLayout>
  );
}

interface DecidedRowProps {
  a: DecidedAction;
  /** Read on its own for a link, not among the rows loaded. */
  linked: boolean;
  open: boolean;
  current: boolean;
  onOpen: (key: string) => void;
  onFocus: (key: string) => void;
}

/** A decided ask: what it touched, what it was, who asked and how it was decided; its outcome and when. */
const DecidedRow = memo(function DecidedRow({ a, linked, open, current, onOpen, onFocus }: DecidedRowProps): ReactElement {
  return (
    <Row
      id={decidedKey(a.id)}
      title={capWords(a.label ?? a.summary)}
      lead={askMark(a.tool, "{}")}
      tone="muted"
      meta={[a.asker ? capWords(a.asker, 60) : null, outcomeWords(a), `#${a.id}`, linked ? "Linked" : null]}
      status={<StatusPill state={a.status} />}
      time={<When at={whenOf(a)} say="clock" />}
      open={open}
      current={current}
      onOpen={onOpen}
      onFocus={onFocus}
    />
  );
});

/** A decided ask's facts: what it was, who asked, when, how it was decided and where, and what KOS said. */
function DecidedPane({ a, onClose, onOpenChat }: { a: DecidedAction; onClose: () => void; onOpenChat: (id: string) => void }): ReactElement {
  const facts = [
    { label: "Step", value: toolWords(a.tool) },
    ...(a.asker ? [{ label: "Asked by", value: capWords(a.asker, 60) }] : []),
    { label: "Asked", value: momentWords(a.requestedAt) },
    { label: "Decided", value: decidedWords({ status: a.status, decidedVia: a.decidedVia ?? null, decidedAt: a.decidedAt, requestedAt: a.requestedAt }) },
    ...(a.decidedDevice ? [{ label: "Device", value: a.decidedDevice }] : []),
    ...(a.reason ? [{ label: "Why it asked", value: capWords(a.reason, 400) }] : []),
  ];
  return (
    <DetailPane
      title={a.label ?? capWords(a.summary)}
      mark={
        <span className="list-row-tile inbox-mark" data-tone="muted">
          {askMark(a.tool, "{}")}
        </span>
      }
      sub={
        <>
          #{a.id} · {outcomeWords(a)}
        </>
      }
      pill={<StatusPill state={a.status} />}
      backLabel="Inbox"
      onClose={onClose}
      {...(a.conversationId
        ? {
            primary: (
              <button type="button" className="btn btn--primary" onClick={() => onOpenChat(a.conversationId!)}>
                Open the chat
              </button>
            ),
          }
        : {})}
    >
      {a.decidedBy === AUTO_DECIDER && (
        <PaneSection>
          <p className="inbox-pane-text">
            <Tag>Auto mode</Tag> This chat was set to Auto, so KOS went ahead without asking you.
          </p>
        </PaneSection>
      )}
      <PaneSection>
        <Facts facts={facts} />
      </PaneSection>
      {a.why && (
        <PaneSection label="KOS said">
          <p className="inbox-pane-text inbox-pane-quote">{capWords(a.why, 1000)}</p>
        </PaneSection>
      )}
    </DetailPane>
  );
}
