import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";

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
  toast,
  useChoice,
  useHeldMenu,
  heldItems,
  useListKeys,
  usePaneMode,
  useSheetMode,
  When,
  type ChipOption,
  type SubPages,
  type StatusTone,
} from "@kos/kit";
import { errorWords } from "@kos/shared";

import { api, type FailingJob, type InboxData, type PendingAction } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { capWords } from "./blobstate.js";
import { InboxDecided } from "./InboxDecided.js";
import { AskPane, type AskKeyPress, FailurePane, IdeaPane, leadOf, MemoryPane, RowChat, RowDeny } from "./InboxPanes.js";
import { askIdOf, askKey, askKeyVerdict, waitChip, waitingOf, waitMeta, waitSaid, waitShown, waitTitle, type InboxSub, useShownSince, type WaitFilter, type Waiting } from "./inboxstate.js";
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

/** How often the rows' "m left" are read again. */
const TICK_MS = 30_000;

function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Why a promise was turned down, in words. */
const reasonOf = (r: PromiseRejectedResult): string => (r.reason instanceof Error ? r.reason.message : String(r.reason));

const FILTER_WORDS: Record<WaitFilter, string> = { all: "All", ask: "Approvals", memory: "Memory", failure: "Failures", idea: "Ideas" };

/** The chat behind a row, where it has one: the one that asked, or the one KOS is fixing a failure in. */
function chatOf(w: Waiting | undefined): string | null {
  if (w?.kind === "ask") return w.ask.conversationId;
  if (w?.kind === "failure") return w.failure.fixing?.conversationId ?? null;
  return null;
}

export function InboxPage({ data, highlight, view, deciding, onDecide, onOpenChat, onOpenBrowser, onDismissFailure, onOpenFailure, onFixFailure, onChanged }: InboxPageProps): ReactElement {
  /** A link to an ask no longer waiting: shown on Decided, which finds it there. */
  const [linkedDecided, setLinkedDecided] = useState(false);
  const phone = useSheetMode();
  const sub: InboxSub = view === "decided" || (highlight !== undefined && linkedDecided) ? "decided" : "waiting";
  const [filter, setFilter] = useState<WaitFilter>("all");
  const [query, setQuery] = useState("");
  /** The row in the pane. */
  const [shown, setShown] = useState<string | null>(null);
  /** Where the keys are. */
  const [current, setCurrent] = useState<string | null>(null);
  /** Asks being denied from the BulkBar. */
  const [denying, setDenying] = useState<ReadonlySet<number>>(new Set());
  /** What the last a or d came to on the open ask, when it decided nothing. */
  const [keyNote, setKeyNote] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const press = useRef<AskKeyPress | null>(null);
  const mode = usePaneMode();
  const now = useNow(TICK_MS);

  const items = useMemo(() => waitingOf(data), [data]);
  const rows = useMemo(() => items.filter((w) => waitShown(w, filter, query)), [items, filter, query]);
  const ids = useMemo(() => rows.map((w) => w.key), [rows]);
  const askIds = useMemo(() => rows.filter((w) => w.kind === "ask").map((w) => w.key), [rows]);
  const choice = useChoice(askIds);
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);
  const open = shown === null ? undefined : items.find((w) => w.key === shown);
  const busy = useMemo(() => new Set([...deciding, ...denying]), [deciding, denying]);

  /** When the pane came to show what it shows: a new row, or the same ask saying something else. */
  const openSays = open?.kind === "ask" ? `${open.key}\n${open.ask.tool}\n${open.ask.args}\n${open.ask.title ?? ""}\n${open.ask.summary ?? ""}` : (shown ?? "");
  /**
   * Bumped when the keys come back to the list from a field (Escape from the
   * search, a Tab out of one) or the list is filtered again: what the pane
   * shows is read again before a key decides it.
   */
  const [lookAgain, setLookAgain] = useState(0);
  const again = useCallback(() => setLookAgain((n) => n + 1), []);
  useEffect(again, [query, filter, again]);
  const shownAt = useShownSince(`${openSays}\n${lookAgain}`);
  useEffect(() => setKeyNote(null), [openSays]);

  /** The focus onto a row, once the list is drawn again. */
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
  // Shut, the pane gives the focus back to the row it showed.
  // On a phone the row is tapped again, never focused for a keyboard that is not there.
  const close = useCallback((): void => {
    if (shown !== null) {
      setCurrent(shown);
      if (mode !== "page") focusRow(shown);
    }
    setShown(null);
  }, [shown, focusRow, mode]);
  useBackCloses(open !== undefined && mode !== "beside", close);

  /**
   * Rows settled from here, by key: when one leaves the list, the next is
   * opened in its place and the focus goes to its row. One that left for
   * another reason (decided on the phone, lapsed) shuts the pane instead,
   * so nothing new is put under keys that were meant for it.
   */
  const settledHere = useRef(new Set<string>());
  const settle = useCallback((key: string): void => {
    settledHere.current.add(key);
  }, []);
  // A decision that did not hold (the ask still there once nothing is on its way) is no longer one made here.
  useEffect(() => {
    for (const key of settledHere.current) {
      const id = askIdOf(key);
      if (id !== null && !busy.has(id) && items.some((w) => w.key === key)) settledHere.current.delete(key);
    }
  }, [busy, items]);
  const lastOrder = useRef<string[]>([]);
  useEffect(() => {
    const before = lastOrder.current;
    lastOrder.current = ids;
    if (shown === null || data === null || items.some((w) => w.key === shown)) return;
    const at = before.indexOf(shown);
    const next = at < 0 ? undefined : [...before.slice(at + 1), ...before.slice(0, at).reverse()].find((k) => ids.includes(k));
    const mine = settledHere.current.delete(shown);
    setShown(mine && next !== undefined ? next : null);
    if (next !== undefined) setCurrent(next);
    focusRow(next ?? null);
  }, [ids, items, shown, data, focusRow]);

  // Filtered out of the list, a row's pane shuts with it: the keys never act on what the list does not show.
  useEffect(() => {
    if (shown !== null && !ids.includes(shown) && items.some((w) => w.key === shown)) setShown(null);
  }, [shown, ids, items]);

  // A link to an ask: shown in the pane while it waits, else on Decided, which finds it there.
  const linked = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (highlight === undefined || data === null || linked.current === highlight) return;
    linked.current = highlight;
    const waits = data.approvals.some((a) => a.id === highlight);
    setLinkedDecided(!waits);
    setQuery("");
    if (waits) {
      setFilter("all");
      openRow(askKey(highlight));
    }
  }, [highlight, data, openRow]);
  // Another sub-page: nothing it showed stays open or chosen.
  const shownSub = useRef(sub);
  useEffect(() => {
    if (shownSub.current === sub) return;
    shownSub.current = sub;
    setShown(null);
    choice.clear();
  }, [sub, choice.clear]);

  // A linked ask's row is scrolled to once it is drawn.
  const scrolledTo = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (highlight === undefined || scrolledTo.current === highlight || sub !== "waiting") return;
    const row = list.current?.querySelector(`[data-row-id="${askKey(highlight)}"]`);
    if (!row) return;
    scrolledTo.current = highlight;
    row.scrollIntoView({ block: "center" });
  }, [highlight, ids, sub]);

  /** The ask a key is pressing the card for, so its yes goes to the host marked as a key's. */
  const keyedFor = useRef<number | null>(null);
  const decide = useCallback(
    (id: number, approved: boolean, remember?: boolean, code?: string): void => {
      const keyed = keyedFor.current === id;
      keyedFor.current = null;
      settle(askKey(id));
      onDecide(id, approved, remember, code, keyed && approved);
    },
    [onDecide, settle],
  );

  /** Deny each chosen ask on its own: how many were denied is said, and those that were not stay chosen, with why. */
  const denyChosen = (asks: readonly PendingAction[]): void => {
    setDenying(new Set(asks.map((a) => a.id)));
    void Promise.allSettled(
      asks.map((a) =>
        api.deny(a.id).then((r) => {
          if (!r.ok) throw new Error(r.message);
        }),
      ),
    ).then((results) => {
      setDenying(new Set());
      onChanged();
      const denied = asks.filter((_, i) => results[i]!.status === "fulfilled");
      const failed = results.filter((x): x is PromiseRejectedResult => x.status === "rejected");
      if (denied.length === 0) {
        toast.error(capWords(errorWords(reasonOf(failed[0]!))));
        return;
      }
      // A no is said in the quiet tone, and never offers Undo: an ask once decided stays decided.
      if (failed.length === 0) {
        toast.info(denied.length === 1 ? `Denied: ${waitTitle({ kind: "ask", key: askKey(denied[0]!.id), at: 0, ask: denied[0]! })}` : `Denied ${denied.length} asks`);
        return;
      }
      toast.warning(`Denied ${denied.length} of ${asks.length}; ${failed.length} failed`, { description: capWords(errorWords(reasonOf(failed[0]!))) });
    });
  };

  const onAskKey = (approved: boolean): void => {
    const openAsk = open?.kind === "ask" ? open.ask : undefined;
    const verdict = askKeyVerdict(approved, { current, open: shown, openAsk, shownAt: shownAt.current, busy: openAsk !== undefined && busy.has(openAsk.id), now: Date.now() });
    if (verdict.act === "open") openRow(verdict.key);
    else if (verdict.act === "button") setKeyNote(verdict.why);
    else if (verdict.act === "wait") setKeyNote("Just shown. Read it, then press again.");
    else if (verdict.act === "lapsed") setKeyNote("This ask has lapsed. Nothing will run.");
    else if (verdict.act === "decide") {
      keyedFor.current = verdict.id;
      press.current?.press(verdict.id, verdict.approved);
      keyedFor.current = null;
    }
  };
  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: sub === "waiting" && !(mode === "page" && open),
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
      a: () => onAskKey(true),
      d: () => onAskKey(false),
      o: (key) => {
        const chat = chatOf(items.find((w) => w.key === key));
        if (chat) onOpenChat(chat);
      },
    },
  });

  // The rows' verbs, the same functions every render, so a row redraws only when what it shows changes.
  // A finger's long press on a row: what its hover holds (its chat, Deny) and its pane's ⋯, by the same calls. Approve stays on the ask itself, under what it says.
  const held = useHeldMenu((key) => {
    const w = items.find((each) => each.key === key);
    if (!w) return undefined;
    const chat = chatOf(w);
    return {
      label: waitTitle(w),
      items: heldItems(
        [
          { label: "Open", act: () => openRow(key) },
          w.kind === "failure" && !w.failure.fixing && { label: "Put KOS on it", act: () => onFixFailure(w.failure) },
          w.kind === "failure" && { label: w.failure.key.startsWith("cron:") ? "Open the schedule" : "Open what failed", act: () => onOpenFailure(w.failure.key) },
          chat !== null && { label: "Open chat", act: () => onOpenChat(chat) },
        ],
        {
          ...(w.kind === "ask" ? { select: () => choice.toggle(key) } : {}),
          danger: [
            w.kind === "ask" && { label: "Deny", act: () => decide(w.ask.id, false) },
            w.kind === "failure" && {
              label: "Dismiss",
              act: () => {
                settle(key);
                onDismissFailure(w.failure.key);
              },
            },
          ],
        },
      ),
    };
  });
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

  /** Whether the bar says how many wait beside its title: a phone's does on the Waiting tab only. */
  const barCounts = items.length > 0 && (sub === "waiting" || !phone);
  const count = (f: WaitFilter): number => items.filter((w) => waitShown(w, f, query)).length;
  const chips: ChipOption<WaitFilter>[] = (["all", "ask", "memory", "failure", "idea"] as const)
    .filter((f) => f === "all" || filter === f || items.some((w) => w.kind === f))
    .map((f) => [f, <>{FILTER_WORDS[f]} <Count n={count(f)} said={f === "all" && barCounts && count(f) === items.length} /></>] as const);
  const pages: SubPages = {
    label: "Inbox",
    current: sub,
    pages: [
      { id: "waiting", label: <span>Waiting <Count n={items.length} said={barCounts} /></span>, href: hrefFor({ name: "inbox" }) },
      { id: "decided", label: "Decided", href: hrefFor({ name: "inbox", view: "decided" }) },
    ],
    onGo: replaceHash,
  };
  // On a phone the count is said only over what waits: beside what was decided it would count rows that are not listed.
  const bar = <PageBar title="Inbox" {...(barCounts ? { count: items.length } : {})} search={{
        value: query,
        onChange: setQuery,
        noun: sub === "waiting" ? "what waits" : "what was decided",
        onEscape: () => {
          again();
          focusRow(keyAt);
        },
      }} />;

  if (sub === "decided") {
    return (
      <div className="inbox">
        <InboxDecided bar={bar} pages={pages} query={query} {...(data?.decided ? { mark: data.decided } : {})} {...(highlight !== undefined ? { highlight } : {})} onOpenChat={onOpenChat} />
      </div>
    );
  }

  const chosen = items.flatMap((w) => (w.kind === "ask" && choice.chosen.has(w.key) ? [w.ask] : []));
  // The filter row stays in its cell, hidden and inert, under the bar that takes its place: choosing never moves the list.
  const filterRow = (
    <div className="inbox-filters">
      <div inert={chosen.length > 0 || undefined}>
        <FilterBar pages={pages} {...(items.length > 0 ? { chips: { options: chips, value: filter, onChange: setFilter, label: "Kind" } } : {})} {...(mode === "beside" && items.length > 1 ? { tail: "Soonest to lapse first" } : {})} />
      </div>
      {chosen.length > 0 && (
        <BulkBar count={chosen.length} noun={{ one: "ask", many: "asks" }} onClear={choice.clear}>
          <ConfirmButton
            label="Deny"
            className="btn btn--sm"
            confirmLabel={chosen.length === 1 ? "Deny it" : `Deny all ${chosen.length}`}
            text={`Deny ${chosen.length === 1 ? "this ask" : `${chosen.length} asks`}? Nothing they asked for runs, and a decided ask cannot be undone.`}
            disabled={denying.size > 0 || chosen.some((a) => deciding.has(a.id))}
            onConfirm={() => denyChosen(chosen)}
          />
        </BulkBar>
      )}
    </div>
  );

  const state = listState(data !== null, items.length, rows.length);
  const chipOf = (w: Waiting): { tone: StatusTone; word: string } | null => waitChip(w, busy, now);
  const base = open ? { mode, chip: chipOf(open), onClose: close, onOpenChat } : null;
  const pane =
    open && base ? (
      open.kind === "ask" ? (
        <AskPane key={open.key} {...base} w={open} deciding={busy} onDecide={decide} onOpenBrowser={onOpenBrowser} pressRef={press} keyNote={keyNote} />
      ) : open.kind === "memory" ? (
        <MemoryPane
          key={open.key}
          {...base}
          w={open}
          onResolved={() => {
            settle(open.key);
            onChanged();
          }}
        />
      ) : open.kind === "failure" ? (
        <FailurePane
          key={open.key}
          {...base}
          w={open}
          onFix={onFixFailure}
          onShow={onOpenFailure}
          onDismiss={(key) => {
            settle(open.key);
            onDismissFailure(key);
          }}
        />
      ) : (
        <IdeaPane
          key={open.key}
          {...base}
          w={open}
          onSettled={() => {
            settle(open.key);
            onChanged();
          }}
        />
      )
    ) : undefined;

  return (
    <div className="inbox">
      <ListLayout bar={bar} filter={filterRow} mode={mode} pane={pane}>
        <div
          ref={list}
          className="inbox-rows"
          tabIndex={-1}
          onFocus={(e) => {
            // In from a field (a Tab out of the search): read the pane again before a key decides.
            if (e.relatedTarget instanceof Element && e.relatedTarget.closest("input, textarea, select, [contenteditable]")) again();
          }}
        >
          {state === "loading" && <RowsLoading label="What waits" />}
          {state === "empty" && <EmptyState title="Nothing is waiting on you.">Tool calls that need a yes, memory questions Tidy could not settle, failing jobs and KOS's suggestions show up here.</EmptyState>}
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
            <RowGroup title="Waiting on you" count={rows.length}>
              {rows.map((w) => (
                <WaitRow key={w.key} w={w} chip={chipOf(w)} busy={w.kind === "ask" && busy.has(w.ask.id)} open={w.key === shown} held={held.held === w.key} chosen={choice.chosen.has(w.key)} choosing={choice.chosen.size > 0} current={w.key === keyAt} acts={rowActs} onChoose={choice.toggle} />
              ))}
            </RowGroup>
          )}
        </div>
      </ListLayout>
      {held.menu}
    </div>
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
const WaitRow = memo(function WaitRow({ w, chip, busy, open, held, chosen, choosing, current, acts, onChoose }: WaitRowProps): ReactElement {
  const title = waitTitle(w);
  const said = waitSaid(w);
  const { lead, tone } = leadOf(w);
  const chat = chatOf(w);
  return (
    <Row
      id={w.key}
      title={title}
      lead={lead}
      tone={tone}
      meta={[...waitMeta(w), said && <Purpose said={said} />]}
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
