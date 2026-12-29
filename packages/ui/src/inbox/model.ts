import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import { toast, useChoice, useOpenRow, type Choice, type StatusTone } from "@kos/kit";
import { errorWords } from "@kos/shared";

import { api, type InboxData, type PendingAction } from "../api.js";
import { capWords } from "../blobstate.js";
import { askIdOf, askKey, askKeyVerdict, waitChip, waitingOf, waitShown, waitTitle, type InboxSub, useShownSince, type WaitFilter, type Waiting } from "../inboxstate.js";
import { actionsOf, type Action, type InboxPorts, type Settles } from "./actions.js";

/**
 * What waits on the owner, as the Inbox works it: which rows there are, the
 * one open, what can be done to each, and what a key decides. It knows no
 * width, no pane and no element of the page: a layout draws it and says where
 * the focus is, so every layout decides an ask by the same rules.
 */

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
const reasonOf = (r: PromiseRejectedResult): string => capWords(errorWords(r.reason instanceof Error ? r.reason.message : String(r.reason)));

const KINDS = ["all", "ask", "memory", "failure", "idea"] as const satisfies readonly WaitFilter[];

/** The open ask's own press, which decides only the ask it names. */
export interface AskKeyPress {
  press: (id: number, approved: boolean) => void;
}

export type Decide = (id: number, approved: boolean, remember?: boolean, code?: string, keyed?: boolean) => void;

export interface InboxInput {
  data: InboxData | null;
  /** The sub-page the address names, and the ask it points at. */
  view?: "decided" | undefined;
  highlight?: number | undefined;
  /** Asks on their way to being decided, by the shell. */
  deciding: ReadonlySet<number>;
  ports: InboxPorts & { decide: Decide; dismissFailure: (key: string) => void; changed: () => void };
}

export interface InboxModel {
  sub: InboxSub;
  query: string;
  setQuery: (words: string) => void;
  filter: WaitFilter;
  setFilter: (kind: WaitFilter) => void;
  /** Each kind there is something of, and how many of it the search leaves. */
  kinds: { kind: WaitFilter; count: number }[];
  /** Everything waiting, whatever is filtered. */
  total: number;
  rows: Waiting[];
  ids: string[];
  /** Asks chosen, and denied at once. */
  choice: Choice;
  chosen: PendingAction[];
  denying: boolean;
  denyChosen: () => void;
  /** The row open, in full. */
  open: Waiting | undefined;
  shown: string | null;
  setShown: (key: string | null) => void;
  current: string | null;
  setCurrent: (key: string | null) => void;
  openRow: (key: string) => void;
  /** Where the focus is to go now that a row has left, not how. */
  focus: { key: string | null } | null;
  actions: (w: Waiting) => Action[];
  chipOf: (w: Waiting) => { tone: StatusTone; word: string } | null;
  /** Asks being decided, from here or the shell. */
  busy: ReadonlySet<number>;
  decide: Decide;
  /** An open memory question was answered. */
  answered: (key: string) => void;
  /** A yes or a no by a key, on the row the keys are at. */
  key: (approved: boolean) => void;
  /** What the last key came to on the open ask, when it decided nothing. */
  keyNote: string | null;
  press: RefObject<AskKeyPress | null>;
  /** What the pane shows is to be read again before a key decides it: the keys came back from a field. */
  again: () => void;
}

export function useInboxModel({ data, view, highlight, deciding, ports }: InboxInput): InboxModel {
  /** A link to an ask no longer waiting: shown on Decided, which finds it there. */
  const [linkedDecided, setLinkedDecided] = useState(false);
  const sub: InboxSub = view === "decided" || (highlight !== undefined && linkedDecided) ? "decided" : "waiting";
  const [filter, setFilter] = useState<WaitFilter>("all");
  const [query, setQuery] = useState("");
  /** Asks being denied together. */
  const [denying, setDenying] = useState<ReadonlySet<number>>(new Set());
  const [keyNote, setKeyNote] = useState<string | null>(null);
  const [focus, setFocus] = useState<InboxModel["focus"]>(null);
  const press = useRef<AskKeyPress | null>(null);
  const now = useNow(TICK_MS);
  const latest = useRef(ports);
  latest.current = ports;

  const items = useMemo(() => waitingOf(data), [data]);
  const { shown, setShown, current, setCurrent, open: openRow } = useOpenRow();
  const rows = useMemo(() => items.filter((w) => waitShown(w, filter, query)), [items, filter, query]);
  const ids = useMemo(() => rows.map((w) => w.key), [rows]);
  const askIds = useMemo(() => rows.filter((w) => w.kind === "ask").map((w) => w.key), [rows]);
  const choice = useChoice(askIds);
  const open = shown === null ? undefined : items.find((w) => w.key === shown);
  const busy = useMemo(() => new Set([...deciding, ...denying]), [deciding, denying]);

  /** When the pane came to show what it shows: a new row, or the same ask saying something else. */
  const openSays = open?.kind === "ask" ? `${open.key}\n${open.ask.tool}\n${open.ask.args}\n${open.ask.title ?? ""}\n${open.ask.summary ?? ""}` : (shown ?? "");
  const [lookAgain, setLookAgain] = useState(0);
  const again = useCallback(() => setLookAgain((n) => n + 1), []);
  useEffect(again, [query, filter, again]);
  const shownAt = useShownSince(`${openSays}\n${lookAgain}`);
  useEffect(() => setKeyNote(null), [openSays]);

  /**
   * Rows settled from here, by key: when one leaves the list, the next is
   * opened in its place and the focus goes to its row. One that left for
   * another reason (decided on the phone, lapsed) shuts the pane instead,
   * so nothing new is put under keys that were meant for it.
   */
  const settledHere = useRef(new Set<string>());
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
    setFocus({ key: next ?? null });
  }, [ids, items, shown, data, setShown, setCurrent]);

  // Filtered out of the list, a row's pane shuts with it: the keys never act on what the list does not show.
  useEffect(() => {
    if (shown !== null && !ids.includes(shown) && items.some((w) => w.key === shown)) setShown(null);
  }, [shown, ids, items, setShown]);

  // A link to an ask: shown while it waits, else on Decided, which finds it there.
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
  }, [sub, choice.clear, setShown]);

  const decide = useCallback<Decide>((id, approved, remember, code, keyed) => {
    settledHere.current.add(askKey(id));
    latest.current.decide(id, approved, remember, code, keyed);
  }, []);
  const answered = useCallback((key: string): void => {
    settledHere.current.add(key);
    latest.current.changed();
  }, []);

  /** Suggestions being settled: a second press says nothing more. */
  const resolving = useRef(new Set<number>());
  const settles = useMemo<Settles>(
    () => ({
      deny: (id) => decide(id, false),
      dismissFailure: (key) => {
        settledHere.current.add(`failure:${key}`);
        latest.current.dismissFailure(key);
      },
      resolveIdea: (id, action) => {
        const w = items.find((each) => each.kind === "idea" && each.suggestion.id === id);
        if (!w || resolving.current.has(id)) return;
        resolving.current.add(id);
        void api
          .resolveImprovement(id, action)
          .then((r) => {
            answered(w.key);
            if (action === "dismiss") toast.info(`Dismissed: ${waitTitle(w)}`);
            else if (r.conversationId) latest.current.openChat(r.conversationId);
          })
          .catch((err: unknown) => toast.error(err))
          .finally(() => resolving.current.delete(id));
      },
    }),
    [items, decide, answered],
  );
  const actions = (w: Waiting): Action[] => actionsOf(w, ports, settles);

  const chosen = items.flatMap((w) => (w.kind === "ask" && choice.chosen.has(w.key) ? [w.ask] : []));
  /** Deny each chosen ask on its own: how many were denied is said, and those that were not stay chosen, with why. */
  const denyChosen = (): void => {
    const asks = chosen;
    setDenying(new Set(asks.map((a) => a.id)));
    void Promise.allSettled(
      asks.map((a) =>
        api.deny(a.id).then((r) => {
          if (!r.ok) throw new Error(r.message);
        }),
      ),
    ).then((results) => {
      setDenying(new Set());
      latest.current.changed();
      const denied = asks.filter((_, i) => results[i]!.status === "fulfilled");
      const failed = results.filter((x): x is PromiseRejectedResult => x.status === "rejected");
      if (denied.length === 0) toast.error(reasonOf(failed[0]!));
      // A no is said in the quiet tone, and never offers Undo: an ask once decided stays decided.
      else if (failed.length === 0) toast.info(denied.length === 1 ? `Denied: ${waitTitle({ kind: "ask", key: askKey(denied[0]!.id), at: 0, ask: denied[0]! })}` : `Denied ${denied.length} asks`);
      else toast.warning(`Denied ${denied.length} of ${asks.length}; ${failed.length} failed`, { description: reasonOf(failed[0]!) });
    });
  };

  const key = (approved: boolean): void => {
    const openAsk = open?.kind === "ask" ? open.ask : undefined;
    const verdict = askKeyVerdict(approved, { current, open: shown, openAsk, shownAt: shownAt.current, busy: openAsk !== undefined && busy.has(openAsk.id), now: Date.now() });
    if (verdict.act === "open") openRow(verdict.key);
    else if (verdict.act === "button") setKeyNote(verdict.why);
    else if (verdict.act === "wait") setKeyNote("Just shown. Read it, then press again.");
    else if (verdict.act === "lapsed") setKeyNote("This ask has lapsed. Nothing will run.");
    else if (verdict.act === "decide") press.current?.press(verdict.id, verdict.approved);
  };

  const count = (f: WaitFilter): number => items.filter((w) => waitShown(w, f, query)).length;
  return {
    sub,
    query,
    setQuery,
    filter,
    setFilter,
    kinds: KINDS.filter((f) => f === "all" || filter === f || items.some((w) => w.kind === f)).map((kind) => ({ kind, count: count(kind) })),
    total: items.length,
    rows,
    ids,
    choice,
    chosen,
    denying: denying.size > 0,
    denyChosen,
    open,
    shown,
    setShown,
    current,
    setCurrent,
    openRow,
    focus,
    actions,
    chipOf: (w) => waitChip(w, busy, now),
    busy,
    decide,
    answered,
    key,
    keyNote,
    press,
    again,
  };
}
