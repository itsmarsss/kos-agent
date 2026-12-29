import { memo, useEffect, useMemo, useRef, type ReactElement } from "react";

import {
  BulkBar,
  Count,
  EmptyState,
  FilterBar,
  ListLayout,
  listState,
  PageBar,
  Row,
  RowGroup,
  RowsLoading,
  StatusChip,
  SubPager,
  useHeldMenu,
  heldItems,
  useListKeys,
  useListPane,
  useSheetMode,
  When,
  type ChipOption,
  type MenuItem,
  type SubPages,
  type StatusTone,
} from "@kos/kit";

import type { FailingJob, InboxData } from "./api.js";
import { chatOf, type Action } from "./inbox/actions.js";
import { useInboxModel, type InboxModel } from "./inbox/model.js";
import { useDecidedAhead } from "./inbox/decided.js";
import { InboxDecided } from "./InboxDecided.js";
import { AskPane, FailurePane, IdeaPane, leadOf, MemoryPane, RowChat, RowDeny } from "./InboxPanes.js";
import { askIdOf, askKey, waitMeta, waitSaid, waitTitle, type InboxSub, type WaitFilter, type Waiting } from "./inboxstate.js";
import { ConfirmButton } from "./kit.js";
import { replaceHash } from "./navhistory.js";
import { hrefFor } from "./routes.js";

/**
 * Everything waiting on you, one row each, the soonest to lapse first.
 *
 * Tool approvals, memory's open questions, failing jobs and KOS's
 * suggestions, in one list, so ten asks are ten rows and not ten cards. A
 * row opens its pane: an ask as the kit's AskCard, where a and d decide it
 * and o opens its chat. Keys act only on the ask the pane shows, once it has
 * been there a moment, so nothing is approved unseen; an ask that places a
 * secret or may spend money is decided only by its button. What was decided
 * is the other sub-page, on the same rows.
 */

export interface InboxPageProps {
  data: InboxData | null;
  /** An approval to show first, by number: the one a link in a chat pointed at, waiting or decided. */
  highlight?: number;
  /** The sub-page the address names: what was decided, else what waits. */
  view?: "decided";
  deciding: ReadonlySet<number>;
  /** `keyed` when a key gave the yes: the host judges it again before it runs. */
  onDecide: (id: number, approved: boolean, remember?: boolean, code?: string, keyed?: boolean) => void;
  onOpenChat: (id: string) => void;
  /** Show the browser window, where a handoff is done by hand. */
  onOpenBrowser?: () => void;
  onDismissFailure: (key: string) => void;
  onOpenFailure: (key: string) => void;
  onFixFailure: (failure: FailingJob) => void;
  /** Something was settled here; the shell re-reads its counts. */
  onChanged: () => void;
}

const FILTER_WORDS: Record<WaitFilter, string> = { all: "All", ask: "Approvals", memory: "Memory", failure: "Failures", idea: "Ideas" };

export function InboxPage({ data, highlight, view, deciding, onDecide, onOpenChat, onOpenBrowser, onDismissFailure, onOpenFailure, onFixFailure, onChanged }: InboxPageProps): ReactElement {
  const phone = useSheetMode();
  const inbox = useInboxModel({
    data,
    view,
    highlight,
    deciding,
    ports: { decide: onDecide, openChat: onOpenChat, openBrowser: onOpenBrowser, fixFailure: onFixFailure, showFailure: onOpenFailure, dismissFailure: onDismissFailure, changed: onChanged },
  });
  const { sub, query, setQuery, total, chosen, again } = inbox;
  const ahead = useDecidedAhead(sub === "waiting", data?.decided);
  /** Whether the bar says how many wait beside its title: a phone's does on the Waiting tab only. */
  const barCounts = total > 0 && (sub === "waiting" || !phone);
  const pages: SubPages = {
    label: "Inbox",
    current: sub,
    pages: [
      { id: "waiting", label: <span>Waiting <Count n={total} said={barCounts} /></span>, href: hrefFor({ name: "inbox" }) },
      { id: "decided", label: "Decided", href: hrefFor({ name: "inbox", view: "decided" }) },
    ],
    onGo: replaceHash,
  };
  // On a phone the count is said only over what waits: beside what was decided it would count rows that are not listed.
  const bar = (of: InboxSub, toList?: () => void): ReactElement => (
    <PageBar
      title="Inbox"
      {...(barCounts ? { count: total } : {})}
      search={{
        value: query,
        onChange: setQuery,
        noun: of === "waiting" ? "what waits" : "what was decided",
        onEscape: () => {
          again();
          toList?.();
        },
      }}
    />
  );
  return (
    <div className="inbox">
      <SubPager
        current={sub}
        held={chosen.length > 0}
        onChange={(id) => replaceHash(pages.pages.find((p) => p.id === id)!.href)}
        pages={[
          { id: "waiting", node: <InboxWaiting inbox={inbox} read={data !== null} highlight={highlight} barCounts={barCounts} pages={pages} bar={(toList) => bar("waiting", toList)} deciding={deciding} onOpenChat={onOpenChat} /> },
          { id: "decided", node: <InboxDecided here={sub === "decided"} bar={bar("decided")} pages={pages} query={query} ahead={ahead} {...(data?.decided ? { mark: data.decided } : {})} {...(highlight !== undefined ? { highlight } : {})} onOpenChat={onOpenChat} /> },
        ]}
      />
    </div>
  );
}

interface InboxWaitingProps {
  inbox: InboxModel;
  /** The Inbox has been read: before it, the list is being read, not empty. */
  read: boolean;
  highlight: number | undefined;
  /** The bar says how many wait, so nothing under it does. */
  barCounts: boolean;
  pages: SubPages;
  /** The Inbox's bar, given the way from its search back to the list. */
  bar: (toList: () => void) => ReactElement;
  deciding: ReadonlySet<number>;
  onOpenChat: (id: string) => void;
}

/** What waits on the owner: the kinds as filters, one list, and the row open. */
function InboxWaiting({ inbox, read, highlight, barCounts, pages, bar, deciding, onOpenChat }: InboxWaitingProps): ReactElement {
  const phone = useSheetMode();
  const list = useRef<HTMLDivElement>(null);
  const { sub, query, setQuery, filter, setFilter, rows, ids, total, choice, chosen, open, shown, current, setCurrent, openRow, focus, busy, decide, again } = inbox;
  const { mode, close, focusRow, listens } = useListPane(list, inbox, open !== undefined);
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);
  useEffect(() => {
    if (focus) focusRow(focus.key);
  }, [focus, focusRow]);

  // A linked ask's row is scrolled to once it is drawn.
  const scrolledTo = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (highlight === undefined || scrolledTo.current === highlight || sub !== "waiting") return;
    const row = list.current?.querySelector(`[data-row-id="${askKey(highlight)}"]`);
    if (!row) return;
    scrolledTo.current = highlight;
    row.scrollIntoView({ block: "center" });
  }, [highlight, ids, sub]);

  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: sub === "waiting" && listens,
    onOpen: openRow,
    onPreview: (key) => (shown === key ? close() : openRow(key)),
    onChoose: (key, extend) => askIdOf(key) !== null && choice.toggle(key, extend),
    onExtend: (to, from) => askIdOf(to) !== null && askIdOf(from) !== null && choice.extend(to, from),
    onChooseAll: choice.all,
    onEscape: () => {
      if (shown !== null) {
        close();
        return true;
      }
      if (choice.chosen.size > 0) {
        choice.clear();
        return true;
      }
      return false;
    },
    verbs: {
      a: () => inbox.key(true),
      d: () => inbox.key(false),
      o: (key) => {
        const chat = chatOf(rows.find((w) => w.key === key));
        if (chat) onOpenChat(chat);
      },
    },
  });

  // A finger's long press on a row: what can be done to it, but for what is to be read first. Approve stays on the ask itself, under what it says.
  const held = useHeldMenu((key) => {
    const w = rows.find((each) => each.key === key);
    if (!w) return undefined;
    const offered = inbox.actions(w).filter((a) => !a.read);
    const item = (a: Action): MenuItem => ({ label: a.label, act: a.run });
    return {
      label: waitTitle(w),
      items: heldItems([{ label: "Open", act: () => openRow(key) }, ...offered.filter((a) => a.tone !== "danger").map(item)], {
        ...(w.kind === "ask" ? { select: () => choice.toggle(key) } : {}),
        danger: offered.filter((a) => a.tone === "danger").map(item),
      }),
    };
  });
  // The rows' verbs, the same functions every render, so a row redraws only when what it shows changes.
  const latestActs = useRef<RowActs | null>(null);
  latestActs.current = { open: openRow, focus: setCurrent, deny: (id) => decide(id, false), chat: onOpenChat, hold: held.onHold };
  const rowActs = useMemo<RowActs>(
    () => ({
      open: (key) => latestActs.current?.open(key),
      focus: (key) => latestActs.current?.focus(key),
      deny: (id) => latestActs.current?.deny(id),
      chat: (id) => latestActs.current?.chat(id),
      hold: (key, at) => latestActs.current?.hold(key, at),
    }),
    [],
  );

  const chips: ChipOption<WaitFilter>[] = inbox.kinds.map(({ kind, count }) => [kind, <>{FILTER_WORDS[kind]} <Count n={count} said={kind === "all" && barCounts && count === total} /></>] as const);
  // The filter row stays in its cell, hidden and inert, under the bar that takes its place: choosing never moves the list.
  const filterRow = (
    <div className="inbox-filters">
      <div inert={chosen.length > 0 || undefined}>
        <FilterBar pages={pages} {...(total > 0 ? { chips: { options: chips, value: filter, onChange: setFilter, label: "Kind" } } : {})} />
      </div>
      {chosen.length > 0 && (
        <BulkBar count={chosen.length} noun={{ one: "ask", many: "asks" }} onClear={choice.clear}>
          <ConfirmButton
            label="Deny"
            className="btn btn--sm"
            confirmLabel={chosen.length === 1 ? "Deny it" : `Deny all ${chosen.length}`}
            text={`Deny ${chosen.length === 1 ? "this ask" : `${chosen.length} asks`}? Nothing they asked for runs, and a decided ask cannot be undone.`}
            disabled={inbox.denying || chosen.some((a) => deciding.has(a.id))}
            onConfirm={inbox.denyChosen}
          />
        </BulkBar>
      )}
    </div>
  );

  const state = listState(read, total, rows.length);
  const base = open ? { mode, chip: inbox.chipOf(open), actions: inbox.actions(open), onClose: close } : null;
  const pane =
    open && base ? (
      open.kind === "ask" ? (
        <AskPane key={open.key} {...base} w={open} deciding={busy} onDecide={decide} pressRef={inbox.press} keyNote={inbox.keyNote} />
      ) : open.kind === "memory" ? (
        <MemoryPane key={open.key} {...base} w={open} onResolved={() => inbox.answered(open.key)} />
      ) : open.kind === "failure" ? (
        <FailurePane key={open.key} {...base} w={open} />
      ) : (
        <IdeaPane key={open.key} {...base} w={open} />
      )
    ) : undefined;

  return (
    <>
      <ListLayout bar={bar(() => focusRow(keyAt))} filter={filterRow} mode={mode} pane={pane}>
        <div
          ref={list}
          className={`inbox-rows${phone ? " inbox-rows--under-chips" : ""}`}
          tabIndex={-1}
          onFocus={(e) => {
            // In from a field (a Tab out of the search): read the pane again before a key decides.
            if (e.relatedTarget instanceof Element && e.relatedTarget.closest("input, textarea, select, [contenteditable]")) again();
          }}
        >
          {state === "loading" && <RowsLoading label="What waits" />}
          {state === "empty" && <EmptyState title="Nothing is waiting on you." />}
          {state === "no-match" && (
            <EmptyState
              query={{
                noun: "items",
                words: query,
                onClear: () => {
                  setQuery("");
                  setFilter("all");
                },
              }}
            />
          )}
          {rows.length > 0 && (
            // A phone's tab over the list says what it is, and how many.
            <RowGroup label="Waiting on you" {...(phone ? {} : { title: "Waiting on you", count: rows.length, said: rows.length === inbox.kinds.find((k) => k.kind === filter)?.count })}>
              {rows.map((w) => (
                <WaitRow key={w.key} w={w} short={phone} chip={inbox.chipOf(w)} busy={w.kind === "ask" && busy.has(w.ask.id)} open={w.key === shown} held={held.held === w.key} chosen={choice.chosen.has(w.key)} choosing={choice.chosen.size > 0} current={w.key === keyAt} acts={rowActs} onChoose={choice.toggle} />
              ))}
            </RowGroup>
          )}
        </div>
      </ListLayout>
      {held.menu}
    </>
  );
}

/** What a row does, by its key: the page's verbs, kept the same across renders. */
interface RowActs {
  open: (key: string) => void;
  focus: (key: string) => void;
  deny: (id: number) => void;
  chat: (conversationId: string) => void;
  hold: (key: string, at: { x: number; y: number }) => void;
}

interface WaitRowProps {
  w: Waiting;
  /** A phone's: who asks, and no more until it is open. */
  short: boolean;
  chip: { tone: StatusTone; word: string } | null;
  busy: boolean;
  open: boolean;
  /** Its menu is open. */
  held: boolean;
  chosen: boolean;
  /** Asks are chosen: a finger's tap chooses rather than opens. */
  choosing: boolean;
  current: boolean;
  acts: RowActs;
  onChoose: (key: string, extend?: boolean) => void;
}

/** One thing waiting: what it touches, what it is, who asks, its one state and when; its chat and Deny under the pointer. */
const WaitRow = memo(function WaitRow({ w, short, chip, busy, open, held, chosen, choosing, current, acts, onChoose }: WaitRowProps): ReactElement {
  const title = waitTitle(w);
  const said = short ? undefined : waitSaid(w);
  const { lead, tone } = leadOf(w);
  const chat = chatOf(w);
  return (
    <Row
      id={w.key}
      title={title}
      lead={lead}
      tone={tone}
      meta={[...waitMeta(w, short), said && <Purpose said={said} />]}
      status={chip && <StatusChip tone={chip.tone} word={chip.word} quiet />}
      time={<When at={w.at} />}
      // A row with nothing to do under the pointer keeps its time there.
      {...(chat || w.kind === "ask"
        ? {
            actions: (
              <>
                {chat && <RowChat title={title} onOpen={() => acts.chat(chat)} />}
                {w.kind === "ask" && <RowDeny ask={w.ask} title={title} busy={busy} onDeny={acts.deny} />}
              </>
            ),
          }
        : {})}
      open={open}
      held={held}
      onHold={acts.hold}
      chosen={chosen}
      choosing={choosing && w.kind === "ask"}
      current={current}
      onOpen={acts.open}
      onFocus={acts.focus}
      {...(w.kind === "ask" ? { onChoose } : {})}
    />
  );
});

/** What the model said an ask is for, as KOS's words: an element apart from the row's own facts. */
function Purpose({ said }: { said: string }): ReactElement {
  return (
    <span className="inbox-purpose">
      <span className="inbox-purpose-who">KOS says</span> <span className="inbox-purpose-text">{said}</span>
    </span>
  );
}
