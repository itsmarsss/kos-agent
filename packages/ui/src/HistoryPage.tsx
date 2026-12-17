import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  ErrorIcon,
  ChatIcon,
  CheckIcon,
  ClockIcon,
  Count,
  DetailPane,
  EmptyState,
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
import { momentWords, STATE_WORDS } from "@kos/shared";

import { api, type Conversation, type CronJob, type Project, type TimelineStep } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { tookWords } from "./blobstate.js";
import { ProjectMark } from "./ProjectMark.js";
import { runsPages } from "./RunsTabs.js";
import { useSteps, useTimeline, type Steps, type StepsSource } from "./runsdata.js";
import { byDay, dayLabel, errorLine, failStreak, KIND_WORDS, LOOSE_WORDS, looseShown, looseViews, runContext, runShown, stepsWords, viewOfRun, type LooseView, type RunFilter, type RunView } from "./runview.js";
import { scheduleWords } from "./schedule.js";
import { Select } from "./Select.js";

/**
 * What KOS did, one run to a row.
 *
 * A run is a chat's reply, a schedule's run, a blob's, or KOS's own upkeep:
 * one row with its name in words, its project, its kind, how many steps it
 * took and how long, and Done or Failed. Its steps fold under it (Space or
 * the chevron) rather than interleaving with every other run's, and a row
 * opens its pane: a failure quoted, its steps, and Fix in a chat.
 *
 * Runs come a page at a time, newest first, the first page read again as
 * the app polls; steps are read only for a run that is unfolded or opened.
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
  /** One step in full, its arguments and result. */
  onOpenStep: (id: number) => void;
  onOpenChat: (conversationId: string) => void;
  onOpenSchedule: (job: CronJob) => void;
  /** Put KOS on a failure, in its own chat; settles once the chat is open or the ask failed. */
  onFix: (detail: FixDetail) => Promise<void>;
  /** Run a schedule again now; settles once it has run. */
  onRunAgain: (job: CronJob) => Promise<void>;
}

/** Steps a folded-open row shows under it; the rest are in its pane. */
const FOLD_STEPS = 5;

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

export function HistoryPage({ crons, conversations, projects, onOpenStep, onOpenChat, onOpenSchedule, onFix, onRunAgain }: HistoryPageProps): ReactElement {
  const { runs, loose, more, older, error, loadOlder, reload } = useTimeline();
  const steps = useSteps();
  const [filter, setFilter] = useState<RunFilter>("all");
  const [project, setProject] = useState("");
  const [query, setQuery] = useState("");
  /** The row in the pane, by its id. */
  const [shown, setShown] = useState<string | null>(null);
  /** Where the keys are. */
  const [current, setCurrent] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<"fix" | "again" | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const mode = usePaneMode();

  const ctx = useMemo(() => runContext(crons, conversations, projects), [crons, conversations, projects]);
  const items = useMemo<Item[]>(
    () => [
      ...(runs ?? []).map((r): Item => ({ kind: "run", id: String(r.id), at: r.startedAt, view: viewOfRun(r, ctx) })),
      ...looseViews(loose).map((v): Item => ({ kind: "loose", id: v.id, at: v.last, view: v })),
    ],
    [runs, loose, ctx],
  );
  const passes = useCallback((item: Item, f: RunFilter): boolean => (item.kind === "run" ? runShown(item.view, f, project, query) : looseShown(item.view, f, project, query)), [project, query]);
  const rows = useMemo(() => items.filter((i) => passes(i, filter)), [items, passes, filter]);
  const days = useMemo(() => byDay(rows, (i) => i.at), [rows]);
  const ids = useMemo(() => days.flatMap((d) => d.views.map((i) => i.id)), [days]);
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);
  const byId = useCallback((id: string | null): Item | undefined => (id === null ? undefined : items.find((i) => i.id === id)), [items]);
  const shownItem = byId(shown);

  // A row gone from what is read (paged out) takes its pane with it.
  useEffect(() => {
    if (shown !== null && runs !== null && !shownItem) setShown(null);
  }, [shown, runs, shownItem]);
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
  useBackCloses(shownItem !== undefined && mode !== "beside", close);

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
    setBusy("again");
    void onRunAgain(job).finally(() => {
      setBusy(null);
      reload();
    });
  };

  // The rows' verbs, the same functions every render, so a row redraws only when what it shows changes.
  const latest = useRef<RowActs | null>(null);
  latest.current = {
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
    }),
    [],
  );

  // Failed alone carries a count (of what is read, by the project and the search): the rest are views, not something to act on.
  const failedCount = items.filter((i) => passes(i, "failed")).length;
  const chips: ChipOption<RunFilter>[] = CHIP_WORDS.map((c) => [c.value, c.value === "failed" ? <>{c.label} <Count n={failedCount} /></> : c.label, c.title]);
  const withRuns = useMemo(() => new Set(items.flatMap((i) => (i.kind === "run" && i.view.project ? [i.view.project.slug] : []))), [items]);
  const projectOptions = [{ value: "", label: "Any project" }, ...projects.filter((p) => withRuns.has(p.slug) || p.slug === project).map((p) => ({ value: p.slug, label: p.name, icon: <ProjectMark slug={p.slug} name={p.name} colour={p.colour} /> }))];
  const today = days[0]?.day === "Today" ? days[0].views.filter((i) => i.kind === "run").length : 0;
  const state = listState(runs !== null, items.length, rows.length);
  const toFocus = (): void => focusRow(keyAt);

  return (
    <div className="runs">
      {error && <p className="ops-alert ops-alert--err">{error}</p>}
      <ListLayout
        bar={<PageBar title="Runs" search={{ value: query, onChange: setQuery, noun: "runs", onEscape: toFocus }} />}
        filter={
          <FilterBar
            pages={runsPages("history")}
            chips={{ options: chips, value: filter, onChange: setFilter, label: "Show" }}
            select={projectOptions.length > 1 && <Select className="runs-project" value={project} options={projectOptions} onChange={setProject} label="Project" />}
            {...(mode === "beside" && runs !== null ? { tail: `${today} today` } : {})}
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
            <LoosePane view={shownItem.view} steps={steps.of(shownItem.id)} onClose={close} onOpenStep={onOpenStep} />
          ))
        }
      >
        <div ref={list} className="runs-rows" tabIndex={-1}>
          {state === "loading" && <RowsLoading label="Runs" />}
          {state === "empty" && <EmptyState title="Nothing has run yet">Each reply KOS gives, each time a schedule or a blob runs, and KOS's own upkeep shows here, with the steps each took.</EmptyState>}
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
          {days.map(({ day, views: dayRows }) => (
            <RowGroup key={day} title={day} count={dayRows.length}>
              {dayRows.flatMap((item) => {
                const open = folded.has(item.id) && countOf(item) > 0;
                const row =
                  item.kind === "run" ? (
                    <RunRow key={item.id} view={item.view} open={item.id === shown} folded={open} current={item.id === keyAt} acts={acts} />
                  ) : (
                    <LooseRow key={item.id} view={item.view} open={item.id === shown} folded={open} current={item.id === keyAt} acts={acts} />
                  );
                const label = item.kind === "run" ? item.view.name : LOOSE_WORDS[item.view.origin];
                return open ? [row, <StepsFold key={`${item.id}-steps`} id={item.id} label={label} steps={steps.of(item.id)} acts={acts} />] : [row];
              })}
            </RowGroup>
          ))}
          {more && runs !== null && (
            <button type="button" className="btn runs-older" disabled={older} onClick={loadOlder}>
              {older ? "Reading older runs…" : "Show older runs"}
            </button>
          )}
        </div>
      </ListLayout>
    </div>
  );
}

/** What a row does, by the run's id: the page's verbs, kept the same across renders. */
interface RowActs {
  open: (id: string) => void;
  focus: (id: string) => void;
  fold: (id: string) => void;
  openChat: (conversationId: string) => void;
  openStep: (id: number) => void;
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

/** The line under a run's name: its project, its kind, its steps, how long it took. */
function runMeta(v: RunView): ReactNode[] {
  const r = v.run;
  return [
    v.project && (
      <span className="runs-project-bit">
        <ProjectMark slug={v.project.slug} name={v.project.name} colour={v.project.colour} />
        {v.project.name}
      </span>
    ),
    KIND_WORDS[v.kind],
    v.kind === "blob" && v.job ? scheduleWords(v.job.schedule) : null,
    r.steps > 0 ? stepsWords(r.steps) : null,
    r.durationMs ? tookWords(r.durationMs) : null,
  ];
}

const RunRow = memo(function RunRow({ view: v, open, folded, current, acts }: { view: RunView; open: boolean; folded: boolean; current: boolean; acts: RowActs }): ReactElement {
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
      meta={runMeta(v)}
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
      label={`${s.title}${s.detail ? ` ${s.detail}` : ""}${s.isError ? ", failed" : ""}`}
      title={
        <>
          <span className="list-row-title-text">{s.title}</span>
          {s.detail && <span className="runs-step-detail">{s.detail}</span>}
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
function StepsFold({ id, label, steps, acts }: { id: string; label: string; steps: Steps | undefined; acts: RowActs }): ReactElement {
  return (
    <RowFold id={foldIdOf(id)} label={`Steps of ${label}`}>
      {steps === undefined || steps === "loading" ? (
        <Row id={`${id}-reading`} size="compact" title="Reading its steps…" />
      ) : steps === "failed" ? (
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

/** A day's calls outside any run from one origin, as one row: who started them, how many, the last one's time. */
const LooseRow = memo(function LooseRow({ view: v, open, folded, current, acts }: { view: LooseView; open: boolean; folded: boolean; current: boolean; acts: RowActs }): ReactElement {
  const label = LOOSE_WORDS[v.origin];
  return (
    <Row
      id={v.id}
      title={label}
      label={`${label}, outside a run, ${stepsWords(v.n, v.failed)}`}
      lead={<LooseLead origin={v.origin} size={15} />}
      tone="muted"
      meta={["Outside a run", stepsWords(v.n, v.failed)]}
      {...(v.failed > 0 ? { status: <StatusPill state="partial" /> } : {})}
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
  if (steps === undefined || steps === "loading") return <RowsLoading rows={Math.min(3, count)} label="Steps" />;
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

/** What a day's row of calls outside a run opens: who started them, how many, and each. */
function LoosePane({ view: v, steps, onClose, onOpenStep }: { view: LooseView; steps: Steps | undefined; onClose: () => void; onOpenStep: (id: number) => void }): ReactElement {
  const label = LOOSE_WORDS[v.origin];
  return (
    <DetailPane
      title={label}
      mark={<LooseLead origin={v.origin} size={16} />}
      sub={`Outside a run · ${dayLabel(v.from)}`}
      {...(v.failed > 0 ? { pill: <StatusPill state="partial" /> } : {})}
      backLabel="Runs"
      onClose={onClose}
    >
      <PaneSection>
        <p className="runs-loose-why">{LOOSE_WHY[v.origin]}</p>
        <Facts facts={[{ label: "Steps", value: stepsWords(v.n, v.failed) }, { label: "Last", value: momentWords(v.last) }]} />
      </PaneSection>
      <PaneSection label="Steps">
        <PaneSteps steps={steps} count={v.n} onOpenStep={onOpenStep} more={(n) => `And ${n} more.`} />
      </PaneSection>
    </DetailPane>
  );
}

/** Why these calls are no run's, in a line. */
const LOOSE_WHY: Record<LooseView["origin"], string> = {
  you: "What you did on the dashboard yourself: no turn of KOS's ran it.",
  approval: "Asks you said yes to, carried out after the run that asked had gone, or from before asks kept their run.",
  kos: "What KOS did on its own outside a turn: setting up, upkeep, and calls kept before runs were.",
};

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

/** What a run's row opens: what went wrong quoted, its facts, its steps, and what to do about it. */
function RunPane({ view: v, steps, busy, onClose, onOpenStep, onOpenChat, onOpenSchedule, onFix, onRunAgain }: RunPaneProps): ReactElement {
  const r = v.run;
  const failed = v.state === "failed";
  const why = errorLine(r.error);
  const streak = failed ? failStreak(v.job) : null;
  const job = v.job;
  const chat = v.chat;
  const facts = [
    { label: "Started", value: momentWords(r.startedAt) },
    ...(r.durationMs ? [{ label: "Took", value: `${tookWords(r.durationMs).replace(/^took /, "")}${r.steps > 0 ? `, ${stepsWords(r.steps, r.failedSteps)}` : ""}` }] : []),
    ...(job ? [{ label: "Schedule", value: scheduleWords(job.schedule) }] : []),
    ...(job?.enabled && job.nextRunAt ? [{ label: "Next", value: momentWords(job.nextRunAt) }] : []),
  ];
  const againButton = job && (
    <button type="button" className="btn" disabled={busy !== null || job.running === true} onClick={() => onRunAgain(job)}>
      {busy === "again" || job.running ? "Running…" : "Run again"}
    </button>
  );
  const chatButton = (primary: boolean): ReactNode =>
    chat && (
      <button type="button" className={`btn${primary ? " btn--primary" : ""}`} onClick={() => onOpenChat(chat)}>
        Open its chat
      </button>
    );
  return (
    <DetailPane
      title={v.name}
      mark={<RunLead view={v} size={36} />}
      sub={[v.project?.name, KIND_WORDS[v.kind], momentWords(r.startedAt)].filter(Boolean).join(" · ")}
      pill={<StatusPill state={v.state} />}
      {...(failed ? { status: { tone: "failed" as const, word: "Failed" } } : {})}
      backLabel="Runs"
      onClose={onClose}
      primary={
        <>
          {failed ? (
            <button type="button" className="btn btn--primary" disabled={busy !== null} onClick={onFix}>
              {busy === "fix" ? "Starting…" : "Fix in a chat"}
            </button>
          ) : (
            chatButton(true)
          )}
          {againButton}
        </>
      }
      actions={
        <>
          {failed && chatButton(false)}
          {job && (
            <button type="button" className="btn" onClick={() => onOpenSchedule(job)}>
              Open the schedule
            </button>
          )}
        </>
      }
      menu={[...(failed && chat ? [{ label: "Open its chat", act: () => onOpenChat(chat) }] : []), ...(job ? [{ label: "Open the schedule", act: () => onOpenSchedule(job) }] : [])]}
    >
      {why && (
        <PaneSection label={STATE_WORDS[v.state].word}>
          {streak && <p className="runs-streak">{streak}</p>}
          <blockquote className={`runs-error is-${v.state}`}>{why}</blockquote>
        </PaneSection>
      )}
      <PaneSection>
        <Facts facts={facts} />
      </PaneSection>
      {r.steps > 0 && (
        <PaneSection label="Steps">
          <PaneSteps steps={steps} count={r.steps} onOpenStep={onOpenStep} more={(n) => (chat ? `And ${n} more, in its chat.` : `And ${n} more.`)} />
        </PaneSection>
      )}
    </DetailPane>
  );
}
