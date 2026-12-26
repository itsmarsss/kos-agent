import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  heldItems,
  useHeldMenu,
  ChatIcon,
  CheckIcon,
  ClockIcon,
  Count,
  DetailPane,
  EmptyState,
  ErrorIcon,
  Face,
  Facts,
  FilterBar,
  HandIcon,
  IconButton,
  ListLayout,
  listState,
  PageBar,
  PaneSection,
  Row,
  RowFold,
  RowGroup,
  RowsLoading,
  StatusPill,
  useListKeys,
  usePaneMode,
  When,
  WrenchIcon,
  type ChipOption,
} from "@kos/kit";
import { isTransient, momentWords, NO_PROJECT, STATE_WORDS } from "@kos/shared";

import { api, type Conversation, type CronJob, type Project, type TimelineStep } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { tookWords } from "./blobstate.js";
import { ProjectMark } from "./ProjectMark.js";
import { closeTo, onFreeLayer, replaceHash } from "./navhistory.js";
import { hrefFor } from "./routes.js";
import { runsPages } from "./RunsTabs.js";
import { useSteps, useTimeline, type Steps, type StepsSource } from "./runsdata.js";
import { byDay, dayLabel, errorLine, failStreak, KIND_WORDS, LOOSE_WHY, LOOSE_WORDS, looseShown, looseViews, runContext, runShown, stepsWords, viewOfRun, type LooseView, type RunFilter, type RunView } from "./runview.js";
import { scheduleWords } from "./schedule.js";
import { Select } from "./Select.js";

/**
 * What KOS did, one run to a row.
 *
 * A run is a chat's reply, a schedule's run, a blob's, or KOS's own upkeep:
 * one row with its name in words, its project, its kind, how many steps it
 * took and how long, and Done or Failed. Its steps fold under it (Space or
 * the chevron) rather than interleaving with every other run's, and a row
 * opens its pane: a failure quoted, its steps, and what to do about it. What
 * ran outside any run is a row a day and origin beside them.
 *
 * Runs come a page at a time, newest first, kept by the host for the filter,
 * the project and the words searched for; the first page is read again as
 * the page polls, and steps only for what is unfolded or open.
 */

/** What a fix is asked with: the run in words, what went wrong, what kind of thing it was. */
export interface FixDetail {
  label: string;
  error: string;
  what: string;
  ref?: string;
}

export interface HistoryPageProps {
  crons: readonly CronJob[];
  conversations: readonly Conversation[];
  projects: readonly Project[];
  /** A run to open, from a link to it. */
  openRun?: number;
  /** One step in full, its arguments and result. */
  onOpenStep: (id: number) => void;
  onOpenChat: (conversationId: string) => void;
  onOpenSchedule: (job: CronJob) => void;
  /** Put KOS on a failure, in its own chat; settles once the chat is open or the ask failed. */
  onFix: (detail: FixDetail) => Promise<void>;
  /** Run a schedule again now; settles once it has run. */
  onRunAgain: (job: CronJob) => Promise<void>;
  /** Ask an approved ask again, for the owner's yes in the Inbox; settles once it is asked. */
  onAskAgain: (approvalId: number) => Promise<void>;
}

/** Steps a folded-open row shows under it; the rest are in its pane. */
const FOLD_STEPS = 5;
/** How many step rows a pane holds room for while its steps are read. */
const PANE_STEPS_HELD = 8;
/** How long the words searched for settle before the host is asked. */
const SEARCH_SETTLE_MS = 250;

/** A row of History: a run, or a day's calls outside a run from one origin. */
type Item = { kind: "run"; id: string; at: number; view: RunView } | { kind: "loose"; id: string; at: number; view: LooseView };

/** How a row's steps are read, and how many it has. */
const stepsOf = (item: Item): StepsSource =>
  item.kind === "run"
    ? { key: item.id, count: item.view.run.steps, read: () => api.runSteps(item.view.run.id) }
    : { key: item.id, count: item.view.n, read: () => api.looseSteps(item.view.from, item.view.to, item.view.origin) };
const countOf = (item: Item): number => (item.kind === "run" ? item.view.run.steps : item.view.n);

const CHIP_WORDS: { value: RunFilter; label: string; title: string }[] = [
  { value: "all", label: "All", title: "Every run" },
  { value: "chats", label: "Chats", title: "Each reply KOS gave in a chat" },
  { value: "schedules", label: "Schedules", title: "Each time a schedule ran" },
  { value: "blobs", label: "Blobs", title: "Each time a blob ran" },
  { value: "failed", label: "Failed", title: "Runs that did not do what they were for" },
];

/** The words searched for, once they settle. */
function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

export function HistoryPage({ crons, conversations, projects, openRun, onOpenStep, onOpenChat, onOpenSchedule, onFix, onRunAgain, onAskAgain }: HistoryPageProps): ReactElement {
  const [filter, setFilter] = useState<RunFilter>("all");
  const [project, setProject] = useState("");
  const [query, setQuery] = useState("");
  const words = useSettled(query, SEARCH_SETTLE_MS);
  const { runs, loose, settled, searched, stepsCut, more, older, error, loadOlder, reload, include } = useTimeline({ filter, project, query: words });
  const steps = useSteps();
  /** The row in the pane, by its id. */
  const [shown, setShown] = useState<string | null>(openRun !== undefined ? String(openRun) : null);
  /** Where the keys are. */
  const [current, setCurrent] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<"fix" | "again" | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const mode = usePaneMode();

  // A link to a run opens it, read on its own when no page holds it; until it is read, its pane waits rather than shuts.
  // The address following a row pressed here is no link: that run is already read.
  const linked = useRef<string | null>(openRun !== undefined ? String(openRun) : null);
  const shownNow = useRef(shown);
  shownNow.current = shown;
  useEffect(() => {
    if (openRun === undefined) return;
    const id = String(openRun);
    if (id === shownNow.current && linked.current !== id) return;
    linked.current = id;
    include(openRun);
    setShown(id);
  }, [openRun, include]);
  // Beside the list the address is the truth: Back onto the list's own entry (no `?run=`) shuts the run it showed.
  const hadRun = useRef(openRun);
  const modeNow = useRef(mode);
  modeNow.current = mode;
  useEffect(() => {
    const had = hadRun.current;
    hadRun.current = openRun;
    if (openRun === undefined && had !== undefined && modeNow.current === "beside" && shownNow.current === String(had)) setShown(null);
  }, [openRun]);

  const ctx = useMemo(() => runContext(crons, conversations, projects), [crons, conversations, projects]);
  const items = useMemo<Item[]>(
    () => [
      ...(runs ?? []).map((r): Item => ({ kind: "run", id: String(r.id), at: r.startedAt, view: viewOfRun(r, ctx) })),
      ...looseViews(loose).map((v): Item => ({ kind: "loose", id: v.id, at: v.last, view: v })),
    ],
    [runs, loose, ctx],
  );
  // The host matched the runs to the words; the rows outside a run are matched here, by what they are called.
  const passes = useCallback((item: Item, f: RunFilter): boolean => (item.kind === "run" ? runShown(item.view, f, project) : looseShown(item.view, f, project, words)), [project, words]);
  const rows = useMemo(() => items.filter((i) => passes(i, filter)), [items, passes, filter]);
  const days = useMemo(() => byDay(rows, (i) => i.at), [rows]);
  const ids = useMemo(() => days.flatMap((d) => d.views.map((i) => i.id)), [days]);
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);
  const byId = useCallback((id: string | null): Item | undefined => (id === null ? undefined : items.find((i) => i.id === id)), [items]);
  const shownItem = byId(shown);

  // A row filtered out, or gone from what is read, takes its pane with it; a linked run waits for its read, once.
  useEffect(() => {
    if (linked.current !== null && shownItem) linked.current = null;
    if (shown === null || runs === null) return;
    if (!ids.includes(shown) && !(shown === linked.current && !shownItem)) setShown(null);
  }, [shown, runs, ids, shownItem]);
  // Steps are read for what is unfolded and what is open.
  useEffect(() => {
    for (const item of items) if (countOf(item) > 0 && (folded.has(item.id) || item.id === shown)) steps.want(stepsOf(item));
  }, [items, folded, shown, steps]);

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
  // Shut, the pane gives the focus back to the row it showed.
  const close = useCallback(() => {
    if (shown !== null) {
      setCurrent(shown);
      focusRow(shown);
    }
    setShown(null);
  }, [shown, focusRow]);
  /*
   * Over the list (a sheet, a page), the run is an entry of its own over the list's, and only that entry says `?run=`: the
   * list's says plain History, so Back, the page's back and Escape all land on the list and nothing there opens the run
   * again. A link to a run came in on the list's entry: it is put back to plain History before the run's entry is pushed.
   * Left by a link (its chat), the run's entry stays, so Back comes back to the run.
   */
  const layered = shownItem !== undefined && mode !== "beside";
  useEffect(() => {
    if (layered && window.location.hash !== hrefFor({ name: "history" })) replaceHash(hrefFor({ name: "history" }));
  }, [layered]);
  useBackCloses(layered, close, { keep: true, stays: shownItem !== undefined });
  // The address says which run is open, so it can be sent or come back to; a day's row outside a run, or none, takes it off.
  useEffect(() => {
    const href = shown !== null && !shown.startsWith("loose:") ? hrefFor({ name: "history", run: Number(shown) }) : hrefFor({ name: "history" });
    // Shut beside the list on the run's kept entry (the window widened while it was over it): back onto the list's own, even where the address is the list's already (a row with no address of its own).
    if (shown === null && onFreeLayer()) closeTo(href);
    else if (window.location.hash !== href) replaceHash(href);
  }, [shown, layered]);

  const toggleFold = useCallback((id: string): void => {
    setFolded((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: !(mode === "page" && shownItem),
    onOpen: setShown,
    onPreview: (id) => {
      const item = byId(id);
      if (item && countOf(item) > 0) toggleFold(id);
    },
    onEscape: () => {
      if (shown === null) return false;
      close();
      return true;
    },
    verbs: {
      o: (id) => {
        const item = byId(id);
        if (item?.kind === "run" && item.view.chat) onOpenChat(item.view.chat);
      },
    },
  });

  const fix = (v: RunView): void => {
    if (busy !== null) return;
    const s = steps.of(String(v.run.id));
    const failedStep = typeof s === "object" ? s.steps.find((x) => x.isError)?.error : undefined;
    setBusy("fix");
    void onFix({
      label: v.name,
      error: v.run.error ?? failedStep ?? "the run reported an error",
      what: v.kind === "schedule" ? "scheduled job" : v.kind === "chat" ? "chat reply" : v.kind === "blob" ? "blob run" : "run",
      ref: `run #${v.run.id}`,
    }).finally(() => setBusy(null));
  };
  const again = (job: CronJob): void => {
    if (busy !== null) return;
    setBusy("again");
    void onRunAgain(job).finally(() => {
      setBusy(null);
      reload();
    });
  };

  // A finger's long press on a run: what its pane's buttons and ⋯ do, by the same calls.
  const held = useHeldMenu((id) => {
    const item = byId(id);
    if (!item) return undefined;
    if (item.kind !== "run") return undefined;
    const v = item.view;
    const { chat, job } = v;
    return {
      label: v.name,
      items: heldItems([
        { label: "Open", act: () => latest.current?.open(id) },
        chat !== undefined && chat !== null && { label: "Open its chat", act: () => onOpenChat(chat) },
        job && { label: "Open the schedule", act: () => onOpenSchedule(job) },
        job && { label: "Run again", act: () => again(job), disabled: busy !== null || job.running === true },
      ]),
    };
  });
  // The rows' verbs, the same functions every render, so a row redraws only when what it shows changes.
  const latest = useRef<RowActs | null>(null);
  latest.current = {
    hold: held.onHold,
    open: (id) => {
      setCurrent(id);
      setShown(id);
    },
    focus: setCurrent,
    fold: toggleFold,
    openChat: onOpenChat,
    openStep: onOpenStep,
  };
  const acts = useMemo<RowActs>(
    () => ({
      open: (id) => latest.current?.open(id),
      focus: (id) => latest.current?.focus(id),
      fold: (id) => latest.current?.fold(id),
      openChat: (id) => latest.current?.openChat(id),
      openStep: (id) => latest.current?.openStep(id),
      hold: (id, at) => latest.current?.hold(id, at),
    }),
    [],
  );

  // Failed alone carries a count (of what is read, in the project): the rest are views, not something to act on.
  const failedCount = items.filter((i) => passes(i, "failed")).length;
  const chips: ChipOption<RunFilter>[] = CHIP_WORDS.map((c) => [c.value, c.value === "failed" ? <>{c.label} <Count n={failedCount} /></> : c.label, c.title]);
  const projectOptions = [
    { value: "", label: "Any project" },
    { value: NO_PROJECT, label: "No project" },
    ...[...projects].sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ value: p.slug, label: p.name, icon: <ProjectMark slug={p.slug} name={p.name} colour={p.colour} /> })),
  ];
  const runsOf = (day: readonly Item[]): number => day.filter((i) => i.kind === "run").length;
  const today = days[0]?.day === "Today" ? runsOf(days[0].views) : 0;
  const state = listState(runs !== null, items.length, rows.length);
  const narrow = mode === "page";
  const toFocus = (): void => focusRow(keyAt);

  return (
    <div className="runs">
      {error && <p className="ops-alert ops-alert--err">{error}</p>}
      <ListLayout
        bar={
          <PageBar
            title="Runs"
            search={{ value: query, onChange: setQuery, noun: "runs", onEscape: toFocus }}
            // Narrow, the project and today's count leave the filter row: they are in the bar's menu.
            {...(narrow
              ? {
                  menu: projectOptions.map((o) => ({ label: o.label, act: () => setProject(o.value), checked: project === o.value })),
                  menuRows: <p className="runs-menu-note">{`${today} ${today === 1 ? "run" : "runs"} today`}</p>,
                }
              : {})}
          />
        }
        filter={
          <FilterBar
            pages={runsPages("history")}
            chips={{ options: chips, value: filter, onChange: setFilter, label: "Show" }}
            select={<Select className="runs-project" value={project} options={projectOptions} onChange={setProject} label="Project" />}
            {...(mode === "beside" && runs !== null ? { tail: `${today} ${today === 1 ? "run" : "runs"} today` } : {})}
          />
        }
        mode={mode}
        pane={
          shownItem &&
          (shownItem.kind === "run" ? (
            <RunPane
              view={shownItem.view}
              steps={steps.of(shownItem.id)}
              busy={busy}
              onClose={close}
              onOpenStep={onOpenStep}
              onOpenChat={onOpenChat}
              onOpenSchedule={onOpenSchedule}
              onFix={() => fix(shownItem.view)}
              onRunAgain={again}
            />
          ) : (
            <LoosePane view={shownItem.view} steps={steps.of(shownItem.id)} chats={ctx.chats} onClose={close} onOpenStep={onOpenStep} onOpenChat={onOpenChat} onAskAgain={(id) => onAskAgain(id).then(() => steps.reread(stepsOf(shownItem)))} />
          ))
        }
      >
        <div ref={list} className="runs-rows" tabIndex={-1}>
          {state === "loading" && <RowsLoading label="Runs" />}
          {state === "empty" && <EmptyState title="Nothing has run yet" />}
          {state === "no-match" && (
            <EmptyState
              query={{
                noun: "runs",
                words: query,
                onClear: () => {
                  setQuery("");
                  setFilter("all");
                  setProject("");
                },
              }}
            />
          )}
          {days.map(({ day, views: dayRows }) => {
            const n = runsOf(dayRows);
            const outside = dayRows.length - n;
            return (
              <RowGroup key={day} title={day} label={day} count={n} said={filter === "failed" && n === failedCount} {...(outside > 0 ? { action: <span className="runs-group-note">{`${outside} outside a run`}</span> } : {})}>
                {dayRows.flatMap((item) => {
                  const open = folded.has(item.id) && countOf(item) > 0;
                  const row =
                    item.kind === "run" ? (
                      <RunRow key={item.id} view={item.view} open={item.id === shown} held={held.held === item.id} folded={open} current={item.id === keyAt} narrow={narrow} acts={acts} />
                    ) : (
                      <LooseRow key={item.id} view={item.view} open={item.id === shown} folded={open} current={item.id === keyAt} narrow={narrow} acts={acts} />
                    );
                  const label = item.kind === "run" ? item.view.name : LOOSE_WORDS[item.view.origin];
                  return open ? [row, <StepsFold key={`${item.id}-steps`} id={item.id} label={label} count={countOf(item)} steps={steps.of(item.id)} acts={acts} />] : [row];
                })}
              </RowGroup>
            );
          })}
          {stepsCut && <p className="runs-end">Some runs have more steps than a search reads; open one to see them all.</p>}
          {runs !== null && settled && searched !== undefined && more ? (
            // A search reads so far a page: said, so a match older than that is a press away, never out of reach.
            <p className="runs-end">
              {`Searched the newest ${searched.toLocaleString()} runs · `}
              <button type="button" className="btn btn--sm btn--ghost runs-fix" aria-disabled={older} onClick={() => !older && loadOlder()}>
                {older ? "Searching…" : "Search older"}
              </button>
            </p>
          ) : (
            runs !== null &&
            settled &&
            rows.length > 0 &&
            (more ? (
              <button type="button" className="btn runs-older" aria-disabled={older} onClick={() => !older && loadOlder()}>
                {older ? "Reading older runs…" : "Show older runs"}
              </button>
            ) : (
              <p className="runs-end">That's all</p>
            ))
          )}
        </div>
      </ListLayout>
      {held.menu}
    </div>
  );
}

/** What a row does, by its id: the page's verbs, kept the same across renders. */
interface RowActs {
  open: (id: string) => void;
  focus: (id: string) => void;
  fold: (id: string) => void;
  openChat: (conversationId: string) => void;
  openStep: (id: number) => void;
  hold: (id: string, at: { x: number; y: number }) => void;
}

/** A run's mark: a blob's face, else its kind's icon on its tone. */
function RunLead({ view, size }: { view: RunView; size: number }): ReactElement {
  if (view.face) return <Face seed={view.face.seed} look={view.face.look} size={size} label="" />;
  const icon = size > 30 ? 16 : 15;
  if (view.kind === "schedule") return <ClockIcon size={icon} title="" />;
  if (view.kind === "upkeep") return <WrenchIcon size={icon} title="" />;
  return <ChatIcon size={icon} title="" />;
}

const TONES = { chat: "accent", schedule: "violet", blob: "accent", upkeep: "muted" } as const;

/** A run's project, its mark beside its name. */
function ProjectBit({ project }: { project: Project }): ReactElement {
  return (
    <span className="runs-project-bit">
      <ProjectMark slug={project.slug} name={project.name} colour={project.colour} />
      {project.name}
    </span>
  );
}

/**
 * The line under a run's name: its project, its kind, its steps, how long it
 * took. Narrow, the project alone: the mark says the kind, and the rest is
 * in the run's page.
 */
function runMeta(v: RunView, narrow: boolean): ReactNode[] {
  const r = v.run;
  const project = v.project && <ProjectBit project={v.project} />;
  // Narrow, what tells one run of a chat from the next: how much it did.
  if (narrow) return [project, r.steps > 0 ? stepsWords(r.steps, r.failedSteps) : null];
  return [project, KIND_WORDS[v.kind], v.kind === "blob" && v.job ? scheduleWords(v.job.schedule) : null, r.steps > 0 ? stepsWords(r.steps) : null, r.durationMs ? tookWords(r.durationMs) : null];
}

const RunRow = memo(function RunRow({ view: v, open, held, folded, current, narrow, acts }: { view: RunView; open: boolean; held: boolean; folded: boolean; current: boolean; narrow: boolean; acts: RowActs }): ReactElement {
  const id = String(v.run.id);
  const chat = v.chat;
  return (
    <Row
      id={id}
      title={v.name}
      label={`${v.name}, ${STATE_WORDS[v.state].word}`}
      lead={<RunLead view={v} size={30} />}
      tone={TONES[v.kind]}
      {...(v.face ? { bareLead: true } : {})}
      meta={runMeta(v, narrow)}
      size="two"
      status={<StatusPill state={v.state} />}
      time={<When at={v.run.startedAt} say="clock" />}
      {...(chat
        ? {
            actions: (
              <IconButton tone="bare" label={`Open the chat ${v.name} ran in`} onClick={() => acts.openChat(chat)}>
                <ChatIcon size={14} />
              </IconButton>
            ),
          }
        : {})}
      {...(v.run.steps > 0 ? { fold: { open: folded, controls: foldIdOf(id), label: `${stepsWords(v.run.steps)} of ${v.name}`, onToggle: acts.fold } } : {})}
      open={open}
      held={held}
      onHold={acts.hold}
      current={current}
      onOpen={acts.open}
      onFocus={acts.focus}
    />
  );
});

/** One step as a row: what it did and to what, in words; a press opens the call itself. */
function StepRow({ step: s, size = "compact", onOpen }: { step: TimelineStep; size?: "compact" | "two"; onOpen: (id: number) => void }): ReactElement {
  return (
    <Row
      id={`step-${s.id}`}
      size={size}
      label={`${s.title}${s.detail ? ` ${s.detail}` : ""}${s.wouldAsk ? ", would have asked" : ""}${s.isError ? ", failed" : ""}`}
      title={
        <>
          <span className="list-row-title-text">{s.title}</span>
          {s.detail && <span className="runs-step-detail">{s.detail}</span>}
          {s.wouldAsk && <span className="runs-step-asked">{s.wouldAsk === 1 ? "Would have asked" : `${s.wouldAsk} would have asked`}</span>}
        </>
      }
      lead={s.isError ? <ErrorIcon size={13} /> : <span className="runs-step-dot" aria-hidden="true" />}
      tone={s.isError ? "danger" : "muted"}
      {...(size === "two" && s.error ? { meta: [s.error] } : {})}
      time={<When at={s.createdAt} say="clock" />}
      onOpen={() => onOpen(s.id)}
    />
  );
}

/** The fold under a row, by the row's id: an element id with nothing a selector would trip on. */
const foldIdOf = (id: string): string => `steps-${id.replace(/[^a-z0-9-]/gi, "-")}`;

/** A row's first steps, under it; the rest are in its pane. */
function StepsFold({ id, label, count, steps, acts }: { id: string; label: string; count: number; steps: Steps | undefined; acts: RowActs }): ReactElement {
  // While they are read, the room of the rows that will come: the first few, and the line for the rest.
  if (steps === undefined || steps === "loading") return <RowFold id={foldIdOf(id)} label={`Reading the steps of ${label}`} reading={Math.min(count, FOLD_STEPS) + (count > FOLD_STEPS ? 1 : 0)} />;
  return (
    <RowFold id={foldIdOf(id)} label={`Steps of ${label}`}>
      {steps === "failed" ? (
        <Row id={`${id}-unread`} size="compact" title="Its steps could not be read" />
      ) : (
        <>
          {steps.steps.slice(0, FOLD_STEPS).map((s) => (
            <StepRow key={s.id} step={s} onOpen={acts.openStep} />
          ))}
          {steps.total > FOLD_STEPS && <Row id={`${id}-more`} size="compact" title={`${steps.total - FOLD_STEPS} more ${steps.total - FOLD_STEPS === 1 ? "step" : "steps"}`} onOpen={() => acts.open(id)} />}
        </>
      )}
    </RowFold>
  );
}

/** What started a day's calls outside a run, as the row's mark. */
function LooseLead({ origin, size }: { origin: LooseView["origin"]; size: number }): ReactElement {
  if (origin === "approval") return <CheckIcon size={size} title="" />;
  if (origin === "kos") return <WrenchIcon size={size} title="" />;
  return <HandIcon size={size} title="" />;
}

/** An approval carried out that failed is a failure; any other day's failed call, a day with errors. */
const looseState = (v: LooseView): "failed" | "partial" | null => (v.failed === 0 ? null : v.origin === "approval" ? "failed" : "partial");

/** A day's calls outside any run from one origin, as one row: who started them, how many, the last one's time. */
const LooseRow = memo(function LooseRow({ view: v, open, folded, current, narrow, acts }: { view: LooseView; open: boolean; folded: boolean; current: boolean; narrow: boolean; acts: RowActs }): ReactElement {
  const label = LOOSE_WORDS[v.origin];
  const state = looseState(v);
  return (
    <Row
      id={v.id}
      title={label}
      label={`${label}, outside a run, ${stepsWords(v.n, v.failed)}`}
      lead={<LooseLead origin={v.origin} size={15} />}
      tone="muted"
      meta={narrow ? [] : ["Outside a run", stepsWords(v.n, v.failed)]}
      size="two"
      {...(state ? { status: <StatusPill state={state} /> } : {})}
      time={<When at={v.last} say="clock" />}
      fold={{ open: folded, controls: foldIdOf(v.id), label: `${stepsWords(v.n)} of ${label}`, onToggle: acts.fold }}
      open={open}
      current={current}
      onOpen={acts.open}
      onFocus={acts.focus}
    />
  );
});

/** The steps of a list's pane, a failed one with its words, and how many more there are past those read. */
function PaneSteps({ steps, count, onOpenStep, more }: { steps: Steps | undefined; count: number; onOpenStep: (id: number) => void; more: (n: number) => string }): ReactElement {
  // While they are read, the room of the first screenful of them, in their own frame, so the section does not grow under the eye.
  if (steps === undefined || steps === "loading") return <div className="runs-steps"><RowsLoading rows={Math.min(PANE_STEPS_HELD, count)} label="Steps" bare /></div>;
  if (steps === "failed") return <EmptyState variant="inline">Its steps could not be read.</EmptyState>;
  return (
    <div className="runs-steps">
      <RowGroup bare label="Steps">
        {steps.steps.map((s) => (
          <StepRow key={s.id} step={s} size={s.isError && s.error ? "two" : "compact"} onOpen={onOpenStep} />
        ))}
      </RowGroup>
      {steps.total > steps.steps.length && <EmptyState variant="inline">{more(steps.total - steps.steps.length)}</EmptyState>}
    </div>
  );
}

/** What a day's row of calls outside a run opens: who started them, how many, each, and for an approval that failed, ask again. */
function LoosePane({
  view: v,
  steps,
  chats,
  onClose,
  onOpenStep,
  onOpenChat,
  onAskAgain,
}: {
  view: LooseView;
  steps: Steps | undefined;
  chats: ReadonlyMap<string, Conversation>;
  onClose: () => void;
  onOpenStep: (id: number) => void;
  onOpenChat: (conversationId: string) => void;
  onAskAgain: (approvalId: number) => Promise<void>;
}): ReactElement {
  const label = LOOSE_WORDS[v.origin];
  const state = looseState(v);
  const [asking, setAsking] = useState<number | null>(null);
  const failedAsks = typeof steps === "object" ? steps.steps.filter((s) => s.isError && s.approvalId !== undefined) : [];
  const askAgain = (id: number): void => {
    if (asking !== null) return;
    setAsking(id);
    void onAskAgain(id).finally(() => setAsking(null));
  };
  return (
    <DetailPane
      title={label}
      mark={<LooseLead origin={v.origin} size={16} />}
      sub={`Outside a run · ${dayLabel(v.from)}`}
      {...(state ? { pill: <StatusPill state={state} /> } : {})}
      {...(state === "failed" ? { status: { tone: "failed" as const, word: "Failed" } } : {})}
      backLabel="Runs"
      onClose={onClose}
    >
      <PaneSection>
        <p className="runs-loose-why">{LOOSE_WHY[v.origin]}</p>
        <Facts facts={[{ label: "Steps", value: stepsWords(v.n, v.failed) }]} />
      </PaneSection>
      {failedAsks.length > 0 && (
        <PaneSection label="Failed after your yes">
          {failedAsks.map((s) => {
            const chat = s.conversationId && chats.has(s.conversationId) ? s.conversationId : undefined;
            return (
              <div key={s.id} className="runs-ask-again">
                <p className="runs-ask-again-what">
                  {s.title}
                  {s.detail && <span className="runs-step-detail">{s.detail}</span>}
                </p>
                {s.error && <blockquote className="runs-error is-failed">{s.error}</blockquote>}
                <div className="runs-ask-again-acts">
                  {s.askGone ? (
                    <p className="runs-loose-why">That ask is gone; nothing to ask again.</p>
                  ) : s.askedAgain !== undefined ? (
                    // The copy where it is: waiting in the Inbox, or among what was decided there.
                    <a className="btn btn--sm" href={hrefFor({ name: "inbox", id: s.askedAgain })}>
                      Asked again; see the copy
                    </a>
                  ) : (
                    <button type="button" className="btn btn--sm btn--primary" aria-disabled={asking !== null} onClick={() => s.approvalId !== undefined && askAgain(s.approvalId)}>
                      {asking === s.approvalId ? "Asking…" : "Try again"}
                    </button>
                  )}
                  {chat && (
                    <button type="button" className="btn btn--sm" onClick={() => onOpenChat(chat)}>
                      Open the chat it came from
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </PaneSection>
      )}
      <PaneSection label="Steps">
        <PaneSteps steps={steps} count={v.n} onOpenStep={onOpenStep} more={(n) => `And ${n} more.`} />
      </PaneSection>
    </DetailPane>
  );
}

interface RunPaneProps {
  view: RunView;
  steps: Steps | undefined;
  busy: "fix" | "again" | null;
  onClose: () => void;
  onOpenStep: (id: number) => void;
  onOpenChat: (conversationId: string) => void;
  onOpenSchedule: (job: CronJob) => void;
  onFix: () => void;
  onRunAgain: (job: CronJob) => void;
}

/**
 * What a run's row opens: what went wrong quoted, its facts, its steps, and
 * what to do about it. A failure the model's route caused (busy, out of
 * reach) is tried again; any other is fixed in a chat; a fix chat's own run
 * opens its chat rather than fixing a fix.
 */
function RunPane({ view: v, steps, busy, onClose, onOpenStep, onOpenChat, onOpenSchedule, onFix, onRunAgain }: RunPaneProps): ReactElement {
  const r = v.run;
  const failed = v.state === "failed";
  const why = errorLine(r.error);
  const streak = failed ? failStreak(r, v.job) : null;
  const job = v.job;
  const chat = v.chat;
  const transient = failed && isTransient(r.error ?? null);
  const facts = [
    ...(r.durationMs ? [{ label: "Took", value: `${tookWords(r.durationMs).replace(/^took /, "")}${r.steps > 0 ? `, ${stepsWords(r.steps, r.failedSteps)}` : ""}` }] : r.steps > 0 ? [{ label: "Steps", value: stepsWords(r.steps, r.failedSteps) }] : []),
    ...(job ? [{ label: "Schedule", value: scheduleWords(job.schedule) }] : []),
    ...(job?.enabled && job.nextRunAt ? [{ label: "Next", value: momentWords(job.nextRunAt) }] : []),
  ];
  const running = busy === "again" || job?.running === true;
  const againButton = (primary: boolean, word: string): ReactNode =>
    job && (
      <button type="button" className={`btn${primary ? " btn--primary" : ""}`} aria-disabled={busy !== null || running} onClick={() => !running && onRunAgain(job)}>
        {running ? "Running…" : word}
      </button>
    );
  const chatButton = (primary: boolean): ReactNode =>
    chat && (
      <button type="button" className={`btn${primary ? " btn--primary" : ""}`} onClick={() => onOpenChat(chat)}>
        Open its chat
      </button>
    );
  const fixButton = (
    <button type="button" className="btn btn--primary" aria-disabled={busy !== null} onClick={onFix}>
      {busy === "fix" ? "Starting…" : "Fix in a chat"}
    </button>
  );
  // The pair at the thumb: what to do about it first.
  const primary = !failed ? (
    <>
      {chatButton(true)}
      {againButton(false, "Run again")}
    </>
  ) : v.fix ? (
    chatButton(true)
  ) : transient && job ? (
    <>
      {againButton(true, "Try again")}
      {chatButton(false)}
    </>
  ) : (
    <>
      {fixButton}
      {againButton(false, "Run again")}
    </>
  );
  const shownChat = failed && !v.fix && !(transient && job);
  return (
    <DetailPane
      title={v.name}
      mark={<RunLead view={v} size={36} />}
      // Its time held together: "9:25 AM" never breaks over two lines.
      sub={[v.project?.name, KIND_WORDS[v.kind], momentWords(r.startedAt).replace(/ /g, "\u00a0")].filter(Boolean).join(" · ")}
      pill={<StatusPill state={v.state} />}
      {...(failed ? { status: { tone: "failed" as const, word: "Failed" } } : {})}
      backLabel="Runs"
      onClose={onClose}
      primary={primary}
      actions={
        <>
          {shownChat && chatButton(false)}
          {job && (
            <button type="button" className="btn" onClick={() => onOpenSchedule(job)}>
              Open the schedule
            </button>
          )}
        </>
      }
      menu={[...(shownChat && chat ? [{ label: "Open its chat", act: () => onOpenChat(chat) }] : []), ...(job ? [{ label: "Open the schedule", act: () => onOpenSchedule(job) }] : [])]}
    >
      {why && (
        <PaneSection label={STATE_WORDS[v.state].word}>
          {streak && <p className="runs-streak">{streak}</p>}
          <blockquote className={`runs-error is-${v.state}`}>{why}</blockquote>
          {transient && <p className="runs-loose-why">The model was busy or out of reach; nothing of yours is broken.</p>}
        </PaneSection>
      )}
      {facts.length > 0 && (
        <PaneSection>
          <Facts facts={facts} />
        </PaneSection>
      )}
      {r.steps > 0 && (
        <PaneSection label="Steps">
          <PaneSteps steps={steps} count={r.steps} onOpenStep={onOpenStep} more={(n) => (chat ? `And ${n} more, in its chat.` : `And ${n} more.`)} />
        </PaneSection>
      )}
    </DetailPane>
  );
}
