import { memo, useCallback, useMemo, useRef, useState, type ReactElement } from "react";
import { ChatIcon, ClockIcon, Count, EmptyState, Face, FilterBar, heldItems, IconButton, ListLayout, listState, PageBar, PlayIcon, PlusIcon, Row, RowGroup, RowsLoading, StatusPill, useHeldMenu, useListKeys, usePaneMode, When, WrenchIcon, type ChipOption } from "@kos/kit";
import { NO_PROJECT, stateOfRun } from "@kos/shared";

import type { Conversation, CronJob, FaceLook, Project } from "./api.js";
import type { FixDetail } from "./HistoryPage.js";
import { ProjectMark } from "./ProjectMark.js";
import { runsPages } from "./RunsTabs.js";
import { errorLine, failingRuns, momentInLine, streakWords } from "./runview.js";
import { scheduleWords } from "./schedule.js";
import { jobTitle, nextRunWords } from "./schedulewords.js";
import { Select } from "./Select.js";

/**
 * What runs on its own, a row a schedule, grouped by the project it works
 * for: when it runs, how its last run went, what it has cost, and when it
 * runs next. One whose last run failed says why and offers Fix in a chat in
 * its state's place. A row opens the schedule's editor.
 */

export interface SchedulesPageProps {
  crons: readonly CronJob[];
  projects: readonly Project[];
  /** For a blob's face, from its thread. */
  conversations: readonly Conversation[];
  loading: boolean;
  /** The schedule open in the editor. */
  editing: number | null;
  /** The schedule being run by hand. */
  firing: number | null;
  calendarOn: boolean;
  onOpen: (job: CronJob) => void;
  onNew: () => void;
  onRunNow: (job: CronJob) => void;
  onOpenChat: (conversationId: string) => void;
  onFix: (detail: FixDetail) => Promise<void>;
}

type Filter = "all" | "on" | "failing";

const isUpkeep = (c: CronJob): boolean => c.name.startsWith("kos.");
const blobOf = (c: CronJob): string | undefined => (c.name.startsWith("blob.") ? c.name.slice(5) : undefined);

/** How its last run went, in a few words: "last ran yesterday 6:00 PM", "2nd failure in a row", "Never run". */
export function outcomeWords(c: CronJob, now: number = Date.now()): string {
  if (failingRuns(c) > 0) return streakWords(c) ?? "its last run failed";
  const last = c.lastRuns?.[0];
  if (last) return `last ran ${momentInLine(last.startedAt, now)}${stateOfRun(last.status) === "partial" ? ", with errors" : ""}`;
  return c.lastRunAt ? `last ran ${momentInLine(c.lastRunAt, now)}` : "Never run";
}

/** What its runs have cost, when every model they used is priced. */
function spendWords(c: CronJob): string | null {
  const cost = c.spend?.cost;
  return cost !== undefined && cost > 0 ? `$${cost.toFixed(2)} so far` : null;
}

const matches = (c: CronJob, words: string): boolean => `${jobTitle(c.name)} ${c.name} ${scheduleWords(c.schedule)}`.toLowerCase().includes(words.trim().toLowerCase());

export function schedulesShown(c: CronJob, filter: Filter, project: string, query: string): boolean {
  if (project === NO_PROJECT ? Boolean(c.projectSlug) : project && c.projectSlug !== project) return false;
  if (filter === "on" && !c.enabled) return false;
  if (filter === "failing" && failingRuns(c) === 0) return false;
  return !query.trim() || matches(c, query);
}

export function SchedulesPage({ crons, projects, conversations, loading, editing, firing, calendarOn, onOpen, onNew, onRunNow, onOpenChat, onFix }: SchedulesPageProps): ReactElement {
  const [filter, setFilter] = useState<Filter>("all");
  const [project, setProject] = useState("");
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState<string | null>(null);
  const [fixing, setFixing] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const projectOf = useMemo(() => new Map(projects.map((p) => [p.slug, p])), [projects]);
  const faces = useMemo(() => new Map(conversations.flatMap((c) => (c.face ? [[c.id, c.face] as const] : []))), [conversations]);
  // Yours at the root, then each project's, then the blobs', then KOS's own.
  const groupOf = useCallback(
    (c: CronJob): { key: string; title: string } => {
      if (isUpkeep(c)) return { key: "3", title: "KOS's upkeep" };
      if (blobOf(c)) return { key: "2", title: "Blobs" };
      if (c.projectSlug) {
        // A job whose project is gone keeps running under its slug; said so.
        const name = projectOf.get(c.projectSlug)?.name ?? `${c.projectSlug} (no such project)`;
        return { key: `1 ${name}`, title: name };
      }
      return { key: "0", title: "Yours" };
    },
    [projectOf],
  );
  const rows = useMemo(() => crons.filter((c) => schedulesShown(c, filter, project, query)), [crons, filter, project, query]);
  const groups = useMemo(() => {
    const by = new Map<string, { title: string; jobs: CronJob[] }>();
    for (const c of rows) {
      const g = groupOf(c);
      by.set(g.key, { title: g.title, jobs: [...(by.get(g.key)?.jobs ?? []), c] });
    }
    return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, g]) => g);
  }, [rows, groupOf]);
  const ids = useMemo(() => groups.flatMap((g) => g.jobs.map((c) => String(c.id))), [groups]);
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);
  const byId = (id: string): CronJob | undefined => crons.find((c) => String(c.id) === id);

  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    onOpen: (id) => {
      const job = byId(id);
      if (job) onOpen(job);
    },
    verbs: {
      o: (id) => {
        const chat = byId(id)?.conversationId;
        if (chat) onOpenChat(chat);
      },
    },
  });

  const latest = useRef<RowActs | null>(null);
  latest.current = {
    open: (id) => {
      const job = byId(id);
      setCurrent(id);
      if (job) onOpen(job);
    },
    focus: setCurrent,
    openChat: onOpenChat,
    run: (id) => {
      const job = byId(id);
      if (job) onRunNow(job);
    },
    fix: (id) => {
      const job = byId(id);
      if (!job) return;
      setFixing(job.id);
      void onFix({ label: jobTitle(job.name), error: job.lastRuns?.[0]?.error ?? "its last run failed", what: "scheduled job", ref: `cron #${job.id}` }).finally(() => setFixing(null));
    },
  };
  // A finger's long press on a schedule: its hover's verbs and Fix, by the same calls. Pause, Duplicate and Delete are in its form, which Open opens.
  const held = useHeldMenu((id) => {
    const job = byId(id);
    if (!job) return undefined;
    const chat = job.conversationId;
    return {
      label: jobTitle(job.name),
      items: heldItems([
        { label: "Open", act: () => latest.current?.open(id) },
        { label: "Run now", act: () => latest.current?.run(id), disabled: firing === job.id || job.running === true },
        chat !== undefined && chat !== null && { label: "Open chat", act: () => onOpenChat(chat) },
        failingRuns(job) > 0 && { label: "Fix in a chat", act: () => latest.current?.fix(id), disabled: fixing === job.id },
      ]),
    };
  });
  latest.current.hold = held.onHold;
  const acts = useMemo<RowActs>(
    () => ({
      hold: (id, at) => latest.current?.hold?.(id, at),
      open: (id) => latest.current?.open(id),
      focus: (id) => latest.current?.focus(id),
      openChat: (id) => latest.current?.openChat(id),
      run: (id) => latest.current?.run(id),
      fix: (id) => latest.current?.fix(id),
    }),
    [],
  );

  const count = (f: Filter): number => crons.filter((c) => schedulesShown(c, f, project, query)).length;
  const chips: ChipOption<Filter>[] = [
    ["all", <>All <Count n={count("all")} /></>],
    ["on", <>On <Count n={count("on")} /></>, "Each one that runs on its schedule"],
    ["failing", <>Failing <Count n={count("failing")} /></>, "Each one whose last run failed"],
  ];
  const projectOptions = [
    { value: "", label: "Any project" },
    { value: NO_PROJECT, label: "No project" },
    ...[...projects].sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ value: p.slug, label: p.name, icon: <ProjectMark slug={p.slug} name={p.name} colour={p.colour} /> })),
  ];
  const state = listState(!loading, crons.length, rows.length);
  const narrow = usePaneMode() === "page";
  // Narrow, the bar's primary is a small plus and a word; the empty list keeps the words whole.
  const newSchedule = (compact: boolean): ReactElement => (
    <button type="button" className={`btn btn--primary${compact ? " btn--sm runs-new" : ""}`} onClick={onNew} {...(compact ? { "aria-label": "New schedule" } : {})}>
      {compact ? (
        <>
          <PlusIcon size={14} title="" />
          New
        </>
      ) : (
        "New schedule"
      )}
    </button>
  );

  return (
    <div className="runs">
      <ListLayout
        bar={
          <PageBar
            title="Runs"
            search={{ value: query, onChange: setQuery, noun: "schedules" }}
            actions={
              calendarOn && (
                // Each schedule's runs to come and past, by the day, beside everything else dated.
                <a className="btn page-bar-wide" href="#/calendar?view=week">
                  On the calendar
                </a>
              )
            }
            primary={newSchedule(narrow)}
            // Narrow, the project leaves the filter row for the bar's menu, as on History.
            {...(narrow ? { menu: projectOptions.map((o) => ({ label: o.label, act: () => setProject(o.value), checked: project === o.value })) } : {})}
          />
        }
        filter={<FilterBar pages={runsPages("crons")} chips={{ options: chips, value: filter, onChange: setFilter, label: "Show" }} select={<Select className="runs-project" value={project} options={projectOptions} onChange={setProject} label="Project" />} />}
      >
        <div ref={list} className="runs-rows" tabIndex={-1}>
          {state === "loading" && <RowsLoading label="Schedules" />}
          {state === "empty" && (
            <EmptyState title="Nothing runs on its own yet" action={newSchedule(false)}>
              A schedule runs a prompt or a few steps at the times you pick, while nobody is watching. Ask KOS for one in any chat, or write one here.
            </EmptyState>
          )}
          {state === "no-match" && (
            <EmptyState
              query={{
                noun: "schedules",
                words: query,
                onClear: () => {
                  setQuery("");
                  setFilter("all");
                  setProject("");
                },
              }}
            />
          )}
          {groups.map((g) => (
            <RowGroup key={g.title} title={g.title} count={g.jobs.length}>
              {g.jobs.map((c) => (
                <ScheduleRow key={c.id} narrow={narrow} job={c} face={c.conversationId ? faces.get(c.conversationId) : undefined} open={c.id === editing} held={held.held === String(c.id)} current={String(c.id) === keyAt} running={firing === c.id || c.running === true} fixing={fixing === c.id} acts={acts} />
              ))}
            </RowGroup>
          ))}
        </div>
      </ListLayout>
      {held.menu}
    </div>
  );
}

interface RowActs {
  open: (id: string) => void;
  focus: (id: string) => void;
  openChat: (conversationId: string) => void;
  run: (id: string) => void;
  fix: (id: string) => void;
  hold?: (id: string, at: { x: number; y: number }) => void;
}

/**
 * A schedule as a row. Failing, it says why on its line and offers Fix in a
 * chat as words, not a box; narrow, its line is whether it is on and why it
 * fails, the rest in its editor.
 */
const ScheduleRow = memo(function ScheduleRow({ job: c, face, narrow, open, held, current, running, fixing, acts }: { job: CronJob; face: FaceLook | undefined; narrow: boolean; open: boolean; held: boolean; current: boolean; running: boolean; fixing: boolean; acts: RowActs }): ReactElement {
  const id = String(c.id);
  const title = jobTitle(c.name);
  const blob = blobOf(c);
  const failing = failingRuns(c) > 0;
  const why = failing ? errorLine(c.lastRuns?.[0]?.error, 160) : null;
  const chat = c.conversationId;
  return (
    <Row
      id={id}
      title={title}
      label={`${title}, ${running ? "Running" : failing ? "Failing" : c.enabled ? "On" : "Off"}`}
      lead={blob ? <Face seed={blob} look={face ?? {}} size={30} label="" /> : isUpkeep(c) ? <WrenchIcon size={15} title="" /> : <ClockIcon size={15} title="" />}
      tone={isUpkeep(c) ? "muted" : "violet"}
      {...(blob ? { bareLead: true } : {})}
      // Narrow, the next run is on the line under the name rather than in a column of its own, so the name keeps the row's width.
      meta={narrow ? (failing ? [c.enabled ? "On" : "Off", why] : [scheduleWords(c.schedule), c.enabled && c.nextRunAt ? nextRunWords(c.nextRunAt) : null]) : [scheduleWords(c.schedule), outcomeWords(c), why, spendWords(c)]}
      status={
        running ? (
          <StatusPill state="running" />
        ) : failing && narrow ? (
          // Narrow, the state alone: Fix in a chat is in the row's menu and its form.
          <StatusPill state="failed" />
        ) : failing ? (
          <button type="button" className="btn btn--sm btn--ghost runs-fix" aria-disabled={fixing} onClick={() => !fixing && acts.fix(id)}>
            {fixing ? "Starting…" : "Fix in a chat"}
          </button>
        ) : narrow && c.enabled ? null : (
          // Narrow, one that is on says so by its next run on its line; Off keeps its pill.
          <StatusPill state={c.enabled ? "on" : "off"} />
        )
      }
      time={c.enabled && c.nextRunAt && !narrow ? <When at={c.nextRunAt} say="moment" /> : ""}
      actions={
        <>
          {chat && (
            <IconButton tone="bare" label={`Open the chat ${title}'s runs are written into`} onClick={() => acts.openChat(chat)}>
              <ChatIcon size={14} />
            </IconButton>
          )}
          <IconButton tone="bare" label={`Run ${title} now`} disabled={running} onClick={() => acts.run(id)}>
            <PlayIcon size={13} title="" />
          </IconButton>
        </>
      }
      open={open}
      held={held}
      {...(acts.hold ? { onHold: acts.hold } : {})}
      current={current}
      onOpen={acts.open}
      onFocus={acts.focus}
    />
  );
});
