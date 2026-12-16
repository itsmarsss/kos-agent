import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  ErrorIcon,
  ChatIcon,
  ClockIcon,
  Count,
  DetailPane,
  EmptyState,
  Face,
  Facts,
  FilterBar,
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

import { api, type Conversation, type CronJob, type Project, type TimelineRun, type TimelineStep } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { tookWords } from "./blobstate.js";
import { ProjectMark } from "./ProjectMark.js";
import { runsPages } from "./RunsTabs.js";
import { byDay, errorLine, failStreak, KIND_WORDS, runContext, runShown, stepsWords, viewOfRun, type RunFilter, type RunView } from "./runview.js";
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

const POLL_MS = 5000;
/** Steps a folded-open run shows under it; the rest are in its pane. */
const FOLD_STEPS = 5;

type Steps = { steps: TimelineStep[]; total: number } | "loading" | "failed";

/** The runs a page at a time, the first page read again as it polls. */
function useTimeline(): { runs: TimelineRun[] | null; more: boolean; older: boolean; error: string | null; loadOlder: () => void; reload: () => void } {
  const [runs, setRuns] = useState<TimelineRun[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Where the next page starts: the first page's, until an older page is read. */
  const [before, setBefore] = useState<number | null>(null);
  const olderBefore = useRef<number | null | undefined>(undefined);
  const [older, setOlder] = useState(false);

  const reload = useCallback((): void => {
    void api
      .timeline()
      .then((page) => {
        // The first page anew, and what older pages held below it: a run that slid off the first page stays.
        const floor = page.runs.length > 0 ? page.runs[page.runs.length - 1]!.id : Number.MAX_SAFE_INTEGER;
        setRuns((had) => [...page.runs, ...(olderBefore.current === undefined ? [] : (had ?? []).filter((r) => r.id < floor))]);
        setBefore(olderBefore.current === undefined ? page.before : olderBefore.current);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  useEffect(() => {
    reload();
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") reload();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [reload]);

  const loadOlder = useCallback((): void => {
    if (before === null || older) return;
    setOlder(true);
    void api
      .timeline(before)
      .then((page) => {
        olderBefore.current = page.before;
        setRuns((had) => [...(had ?? []), ...page.runs.filter((r) => !had?.some((h) => h.id === r.id))]);
        setBefore(page.before);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setOlder(false));
  }, [before, older]);

  return { runs, more: before !== null, older, error, loadOlder, reload };
}

/** Each run's steps, read when first wanted and again when its count moves (a run still going). */
function useSteps(): { of: (run: TimelineRun) => Steps | undefined; want: (run: TimelineRun) => void } {
  const [cache, setCache] = useState<ReadonlyMap<number, Steps>>(new Map());
  const asked = useRef(new Map<number, number>());
  const want = useCallback((run: TimelineRun): void => {
    if (asked.current.get(run.id) === run.steps) return;
    asked.current.set(run.id, run.steps);
    setCache((c) => (c.has(run.id) ? c : new Map(c).set(run.id, "loading")));
    void api
      .runSteps(run.id)
      .then((r) => setCache((c) => new Map(c).set(run.id, { steps: r.steps, total: r.total })))
      .catch(() => {
        asked.current.delete(run.id);
        setCache((c) => new Map(c).set(run.id, "failed"));
      });
  }, []);
  return useMemo(() => ({ of: (run: TimelineRun) => cache.get(run.id), want }), [cache, want]);
}

const CHIP_WORDS: { value: RunFilter; label: string; title: string }[] = [
  { value: "all", label: "All", title: "Every run" },
  { value: "chats", label: "Chats", title: "Each reply KOS gave in a chat" },
  { value: "schedules", label: "Schedules", title: "Each time a schedule ran" },
  { value: "blobs", label: "Blobs", title: "Each time a blob ran" },
  { value: "failed", label: "Failed", title: "Runs that did not do what they were for" },
];

export function HistoryPage({ crons, conversations, projects, onOpenStep, onOpenChat, onOpenSchedule, onFix, onRunAgain }: HistoryPageProps): ReactElement {
  const { runs, more, older, error, loadOlder, reload } = useTimeline();
  const steps = useSteps();
  const [filter, setFilter] = useState<RunFilter>("all");
  const [project, setProject] = useState("");
  const [query, setQuery] = useState("");
  /** The run in the pane. */
  const [shown, setShown] = useState<number | null>(null);
  /** Where the keys are. */
  const [current, setCurrent] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState<"fix" | "again" | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const mode = usePaneMode();

  const ctx = useMemo(() => runContext(crons, conversations, projects), [crons, conversations, projects]);
  const views = useMemo(() => (runs ?? []).map((r) => viewOfRun(r, ctx)), [runs, ctx]);
  const rows = useMemo(() => views.filter((v) => runShown(v, filter, project, query)), [views, filter, project, query]);
  const days = useMemo(() => byDay(rows), [rows]);
  const ids = useMemo(() => rows.map((v) => String(v.run.id)), [rows]);
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);
  const shownView = shown === null ? undefined : views.find((v) => v.run.id === shown);

  // A run gone from what is read (paged out) takes its pane with it.
  useEffect(() => {
    if (shown !== null && runs !== null && !shownView) setShown(null);
  }, [shown, runs, shownView]);
  // Steps are read for what is unfolded and what is open.
  useEffect(() => {
    for (const v of views) if (v.run.steps > 0 && (folded.has(v.run.id) || v.run.id === shown)) steps.want(v.run);
  }, [views, folded, shown, steps]);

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
      setCurrent(String(shown));
      focusRow(String(shown));
    }
    setShown(null);
  }, [shown, focusRow]);
  useBackCloses(shownView !== undefined && mode !== "beside", close);

  const byId = (id: string): RunView | undefined => views.find((v) => String(v.run.id) === id);
  const toggleFold = useCallback((id: string): void => {
    const n = Number(id);
    setFolded((was) => {
      const next = new Set(was);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  }, []);
  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: !(mode === "page" && shownView),
    onOpen: (id) => setShown(Number(id)),
    onPreview: (id) => {
      if ((byId(id)?.run.steps ?? 0) > 0) toggleFold(id);
    },
    onEscape: () => {
      if (shown === null) return false;
      close();
      return true;
    },
    verbs: {
      o: (id) => {
        const chat = byId(id)?.chat;
        if (chat) onOpenChat(chat);
      },
    },
  });

  const fix = (v: RunView): void => {
    const s = steps.of(v.run);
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
      setShown(Number(id));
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

  // Failed alone carries a count (of the runs read, by the project and the search): the rest are views, not something to act on.
  const failedCount = views.filter((v) => runShown(v, "failed", project, query)).length;
  const chips: ChipOption<RunFilter>[] = CHIP_WORDS.map((c) => [c.value, c.value === "failed" ? <>{c.label} <Count n={failedCount} /></> : c.label, c.title]);
  const withRuns = useMemo(() => new Set(views.map((v) => v.project?.slug).filter((s): s is string => s !== undefined)), [views]);
  const projectOptions = [{ value: "", label: "Any project" }, ...projects.filter((p) => withRuns.has(p.slug) || p.slug === project).map((p) => ({ value: p.slug, label: p.name, icon: <ProjectMark slug={p.slug} name={p.name} colour={p.colour} /> }))];
  const today = days[0]?.day === "Today" ? days[0].views.length : 0;
  const state = listState(runs !== null, views.length, rows.length);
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
          shownView && (
            <RunPane
              view={shownView}
              steps={steps.of(shownView.run)}
              busy={busy}
              onClose={close}
              onOpenStep={onOpenStep}
              onOpenChat={onOpenChat}
              onOpenSchedule={onOpenSchedule}
              onFix={() => fix(shownView)}
              onRunAgain={again}
            />
          )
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
              {dayRows.flatMap((v) => {
                const id = String(v.run.id);
                const open = folded.has(v.run.id) && v.run.steps > 0;
                const row = <RunRow key={id} view={v} open={v.run.id === shown} folded={open} current={id === keyAt} acts={acts} />;
                return open ? [row, <StepsFold key={`${id}-steps`} view={v} steps={steps.of(v.run)} acts={acts} />] : [row];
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
      {...(v.run.steps > 0 ? { fold: { open: folded, controls: `run-${id}-steps`, label: `${stepsWords(v.run.steps)} of ${v.name}`, onToggle: acts.fold } } : {})}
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

/** A run's first steps, under its row. */
function StepsFold({ view: v, steps, acts }: { view: RunView; steps: Steps | undefined; acts: RowActs }): ReactElement {
  const id = String(v.run.id);
  return (
    <RowFold id={`run-${id}-steps`} label={`Steps of ${v.name}`}>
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
          {steps === undefined || steps === "loading" ? (
            <RowsLoading rows={Math.min(3, r.steps)} label="Steps" />
          ) : steps === "failed" ? (
            <EmptyState variant="inline">Its steps could not be read.</EmptyState>
          ) : (
            <div className="runs-steps">
              <RowGroup bare label="Steps">
                {steps.steps.map((s) => (
                  <StepRow key={s.id} step={s} size={s.isError && s.error ? "two" : "compact"} onOpen={onOpenStep} />
                ))}
              </RowGroup>
              {steps.total > steps.steps.length && <EmptyState variant="inline">{`And ${steps.total - steps.steps.length} more, in its chat.`}</EmptyState>}
            </div>
          )}
        </PaneSection>
      )}
    </DetailPane>
  );
}
