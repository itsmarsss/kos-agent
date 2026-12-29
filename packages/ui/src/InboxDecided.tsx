import { memo, useEffect, useRef, type ReactElement, type ReactNode } from "react";

import { AUTO_DECIDER, decidedWords, momentWords, toolWords } from "@kos/shared";
import { Count, DetailPane, EmptyState, Facts, FilterBar, ListLayout, PaneSection, Row, RowGroup, RowsLoading, StatusPill, Tag, useListKeys, useListPane, useSheetMode, When, type ChipOption, type SubPages } from "@kos/kit";

import type { DecidedAction, InboxData } from "./api.js";
import { capWords } from "./blobstate.js";
import { decidedKey, useDecidedModel, whenOf, type DecidedFilter, type DecidedFirst } from "./inbox/decided.js";
import { askMark } from "./InboxPanes.js";

/**
 * What the Inbox has already settled, on the same rows as what waits, so a
 * link to an old ask lands. History is quiet: the latest few, a day at a
 * time, older ones a page at a time, read again only when something new
 * was decided. A row opens its facts in the pane.
 */

const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/** How it was decided and where, without when: the row's time says that. */
export function outcomeWords(a: DecidedAction): string {
  if (a.decidedBy === AUTO_DECIDER) return "by Auto mode";
  return lowerFirst(decidedWords({ status: a.status, decidedVia: a.decidedVia ?? null, decidedAt: null, requestedAt: a.requestedAt, ...(a.unrun ? { unrun: true } : {}) }));
}

/** The same beside its state, which has said the first word. */
export const outcomePlace = (a: DecidedAction): string => outcomeWords(a).replace(/^(approved|denied|lapsed)[\s:;,]*/, "");

export interface InboxDecidedProps {
  /** It is the page shown, not one on its way in or out: its keys are heard. */
  here?: boolean;
  /** The Inbox's bar, whose search this list is searched by. */
  bar: ReactNode;
  /** Waiting and Decided, first in the filter row. */
  pages: SubPages;
  query: string;
  /** How many were decided and the latest: the list is read again only when this changes. */
  mark?: InboxData["decided"];
  /** Its first page, where it was read before this was shown. */
  ahead?: DecidedFirst | null;
  /** An approval a link pointed at: shown and opened. */
  highlight?: number;
  onOpenChat: (id: string) => void;
}

export function InboxDecided({ here = true, bar, pages, query, mark, ahead = null, highlight, onOpenChat }: InboxDecidedProps): ReactElement {
  const phone = useSheetMode();
  const list = useRef<HTMLDivElement>(null);
  const decided = useDecidedModel({ query, mark, ahead, highlight });
  const { shown, current, setCurrent, open: openRow, ids, find } = decided;
  const open = shown === null ? undefined : find(shown);
  const { mode, close, listens } = useListPane(list, decided, open !== undefined);
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);

  // A linked row is scrolled to once it is drawn, which may be a page or a read after the link came.
  const scrolledTo = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (highlight === undefined || scrolledTo.current === highlight) return;
    const row = list.current?.querySelector(`[data-row-id="${decidedKey(highlight)}"]`);
    if (!row) return;
    scrolledTo.current = highlight;
    row.scrollIntoView({ block: "center" });
  }, [highlight, ids]);

  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: here && listens,
    onOpen: openRow,
    onPreview: (key) => (shown === key ? close() : openRow(key)),
    onEscape: () => {
      if (shown === null) return false;
      close();
      return true;
    },
    verbs: {
      o: (key) => {
        const chat = find(key)?.conversationId;
        if (chat) onOpenChat(chat);
      },
    },
  });

  const chips: ChipOption<DecidedFilter>[] = decided.outcomes.map((o) => [o.id, <>{o.label} <Count n={o.count} more={o.more} /></>] as const);
  return (
    <ListLayout bar={bar} filter={<FilterBar pages={pages} chips={{ options: chips, value: decided.filter, onChange: decided.choose, label: "Outcome" }} />} mode={mode} pane={open && <DecidedPane key={open.id} a={open} onClose={close} onOpenChat={onOpenChat} />}>
      <div ref={list} className="inbox-rows" tabIndex={-1}>
        {decided.missing !== null && <p className="hint inbox-missing">No ask #{decided.missing}.</p>}
        {!decided.read && ids.length === 0 && <RowsLoading label="What was decided" />}
        {decided.read && ids.length === 0 && (decided.filter === "all" && !decided.words ? <EmptyState title="Nothing decided yet." /> : <EmptyState query={{ noun: "decisions", words: decided.words, onClear: () => decided.choose("all") }} />)}
        {decided.days.map((g) => (
          // No count by the day: only the rows loaded are known here, not the day's.
          <RowGroup key={g.day} title={g.day}>
            {g.rows.map((a) => (
              <DecidedRow key={a.id} a={a} short={phone} linked={decided.isLinked(a)} open={decidedKey(a.id) === shown} current={decidedKey(a.id) === keyAt} onOpen={openRow} onFocus={setCurrent} />
            ))}
          </RowGroup>
        ))}
        {(decided.older.more || decided.fewer) && (
          <div className="inbox-more">
            {decided.older.more && (
              <button type="button" className="btn btn--sm btn--ghost" disabled={decided.older.loading} aria-busy={decided.older.loading} onClick={decided.older.load}>
                {decided.older.loading ? "Loading…" : "Load older"}
              </button>
            )}
            {decided.fewer && (
              <button type="button" className="btn btn--sm btn--ghost" onClick={decided.fewer}>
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
  /** A phone's: who asked and where it was decided. */
  short: boolean;
  /** Read on its own for a link, not among the rows loaded. */
  linked: boolean;
  open: boolean;
  current: boolean;
  onOpen: (key: string) => void;
  onFocus: (key: string) => void;
}

/** A decided ask: what it touched, what it was, who asked and how it was decided; its outcome and when. */
const DecidedRow = memo(function DecidedRow({ a, short, linked, open, current, onOpen, onFocus }: DecidedRowProps): ReactElement {
  return (
    <Row
      id={decidedKey(a.id)}
      title={capWords(a.label ?? a.summary)}
      lead={askMark(a.tool, "{}")}
      tone="muted"
      meta={[a.asker ? capWords(a.asker, 60) : null, ...(short ? [outcomePlace(a)] : [outcomeWords(a), `#${a.id}`, linked ? "Linked" : null])]}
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
    { label: "Step", value: a.label ?? toolWords(a.tool) },
    ...(a.asker ? [{ label: "Asked by", value: capWords(a.asker, 60) }] : []),
    { label: "Asked", value: momentWords(a.requestedAt) },
    { label: "Decided", value: decidedWords({ status: a.status, decidedVia: a.decidedVia ?? null, decidedAt: a.decidedAt, requestedAt: a.requestedAt, ...(a.unrun ? { unrun: true } : {}) }) },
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
            <Tag>Auto mode</Tag> KOS went ahead without asking you.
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
