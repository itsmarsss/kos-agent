import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  BulkBar,
  ChatFlags,
  ChatIcon,
  Count,
  DetailPane,
  EmptyState,
  Face,
  Facts,
  FilterBar,
  IconButton,
  ListLayout,
  listState,
  moodOf,
  PageBar,
  PaneSection,
  PauseIcon,
  PlayIcon,
  ResumeIcon,
  Row,
  RowGroup,
  RowsLoading,
  StatusChip,
  StatusPill,
  Tag,
  toast,
  useChoice,
  useListKeys,
  usePaneMode,
  When,
  type ChipOption,
} from "@kos/kit";
import { errorWords, momentWords, stateOfRun } from "@kos/shared";

import { AgentEditor, titleOf } from "./AgentEditor.js";
import { api, type AgentInfo, type CronJob, type InvalidAgent } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { blobChip, blobStateOf, lastRunOf, nowLine, STATE_RANK, tookWords, type BlobState, type LastRun } from "./blobstate.js";
import { Drawer } from "./Drawer.js";
import { ConfirmButton } from "./kit.js";
import { hrefFor } from "./routes.js";
import { scheduleWords } from "./schedule.js";
import { lastRunWords } from "./schedulewords.js";
import { groupsOf } from "./ToolPicker.js";

/**
 * The blobs, a row each, its live state first.
 *
 * A blob is a folder under blobs/, and KOS makes them from a request. This
 * list is who works for the owner: the face, what it does and when it runs,
 * and at the right whether it is working, waiting on the owner, failed or
 * paused, and when it last ran. Those at work or waiting come first. A row
 * opens its pane (what it is doing now, its schedule, its last runs, Run
 * now, Pause); Open its chat goes to its own page, its thread beside the
 * panel, so the Chats tab stays the owner's own chats.
 */

export interface AgentsPageProps {
  /** "new" opens the editor for a blank agent. */
  open?: string;
  onOpen: (agent?: string) => void;
  /** Something changed that the rest of the app lists: a thread, a job. */
  onChanged: () => void;
  /** The schedules, for each blob's last runs. */
  crons?: readonly CronJob[];
}

const POLL_MS = 5000;

/** When it runs, in a few words: its schedule, or when asked; paused said after. */
export function runsWhen(a: AgentInfo): string {
  if (!a.job) return "When asked";
  return a.job.enabled ? scheduleWords(a.job.schedule) : `${scheduleWords(a.job.schedule)} · paused`;
}

export type BlobFilter = "all" | "working" | "needs" | "scheduled";

/** A blob as the list reads it: its schedule's job, its last run, its state. */
export interface BlobView {
  blob: AgentInfo;
  job: CronJob | undefined;
  last: LastRun | null;
  state: BlobState;
}

export function viewOf(a: AgentInfo, crons: readonly CronJob[]): BlobView {
  const job = a.job ? crons.find((c) => c.id === a.job!.id) : undefined;
  const last = lastRunOf(a, job);
  return { blob: a, job, last, state: blobStateOf(a, last, job) };
}

const matches = (words: string, query: string): boolean => words.toLowerCase().includes(query.trim().toLowerCase());

/** Whether a blob passes a filter and the words searched for. Needs you holds the failed too: both wait on the owner. */
export function blobShown(v: BlobView, filter: BlobFilter, query: string): boolean {
  const a = v.blob;
  if (query.trim() && !matches(`${a.name} ${titleOf(a.name)} ${a.description}`, query)) return false;
  if (filter === "working") return v.state === "working";
  if (filter === "needs") return v.state === "needs" || v.state === "failed";
  if (filter === "scheduled") return Boolean(a.job);
  return true;
}

/** Working first, then waiting on the owner, then failed, then the rest; by name within each. */
export function byState(a: BlobView, b: BlobView): number {
  return STATE_RANK[a.state] - STATE_RANK[b.state] || titleOf(a.blob.name).localeCompare(titleOf(b.blob.name));
}

/** When a row says it last did something: its last run, or for a blob with no schedule, when it last spoke. */
export function rowTime(v: BlobView): number | null {
  if (v.last?.at) return v.last.at;
  if (!v.blob.job && v.blob.thread?.lastSaid) return v.blob.thread.updatedAt;
  return null;
}

/**
 * The last listing, kept across mounts: coming back from a blob's page shows
 * what it last showed, and the fetch refreshes it in place.
 */
let remembered: { agents: AgentInfo[]; invalid: InvalidAgent[] } | null = null;

export function AgentsPage({ open, onOpen, onChanged, crons = [] }: AgentsPageProps): ReactElement {
  const [agents, setAgents] = useState<AgentInfo[] | null>(remembered?.agents ?? null);
  const [invalid, setInvalid] = useState<InvalidAgent[]>(remembered?.invalid ?? []);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<BlobFilter>("all");
  const [query, setQuery] = useState("");
  /** The blob in the pane. */
  const [shown, setShown] = useState<string | null>(null);
  /** Where the keys are. */
  const [current, setCurrent] = useState<string | null>(null);
  const [editing, setEditing] = useState<AgentInfo | null>(null);
  const [busy, setBusy] = useState(false);
  /** Runs asked for here and not yet answered. */
  const [running, setRunning] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);
  const mode = usePaneMode();

  const load = useCallback(async (): Promise<void> => {
    try {
      const r = await api.agents();
      remembered = { agents: r.agents, invalid: r.invalid };
      setAgents(r.agents);
      setInvalid(r.invalid);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);
  // Polled, so a face changes as its thread does and a run shows up when it lands.
  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") void load();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const views = useMemo(() => (agents ?? []).map((a) => viewOf(a, crons)).sort(byState), [agents, crons]);
  const all = useMemo(() => views.map((v) => v.blob), [views]);
  const rows = useMemo(() => views.filter((v) => blobShown(v, filter, query)), [views, filter, query]);
  // What cannot be read is listed only unfiltered, and under a search only when its name matches.
  const unreadable = useMemo(() => (filter === "all" ? invalid.filter((bad) => matches(`${bad.name} ${bad.path}`, query)) : []), [invalid, filter, query]);
  const ids = useMemo(() => rows.map((v) => v.blob.name), [rows]);
  const keyIds = useMemo(() => [...ids, ...unreadable.map((bad) => bad.path)], [ids, unreadable]);
  const choice = useChoice(ids);
  const shownView = shown === null ? undefined : views.find((v) => v.blob.name === shown);
  // A blob gone from the list (deleted elsewhere) takes its pane with it.
  useEffect(() => {
    if (shown !== null && agents !== null && !shownView) setShown(null);
  }, [shown, agents, shownView]);
  const close = useCallback(() => setShown(null), []);
  // Over the list or in its place, the pane is somewhere Back returns from.
  useBackCloses(shownView !== undefined && mode !== "beside", close);

  // The counts follow the search, so a chip never offers more than it shows.
  const count = (f: BlobFilter): number => views.filter((v) => blobShown(v, f, query)).length;
  const chips: ChipOption<BlobFilter>[] = [
    ["all", <>All <Count n={count("all") + (filter === "all" ? unreadable.length : invalid.filter((bad) => matches(`${bad.name} ${bad.path}`, query)).length)} /></>],
    ["working", <>Working <Count n={count("working")} /></>],
    ["needs", <>Needs you <Count n={count("needs")} /></>, "Waiting on you, or failed"],
    ["scheduled", <>On a schedule <Count n={count("scheduled")} /></>, "Each with a schedule, paused ones too"],
  ];

  /** Act, then read the list again; a failure is said in a toast. */
  const act = async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    try {
      await work();
      await load();
      onChanged();
      return true;
    } catch (err) {
      toast.error(err);
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** Pause or resume blobs' schedules, at once, with Undo. */
  const setOn = async (which: readonly AgentInfo[], on: boolean): Promise<void> => {
    const jobs = which.filter((a) => a.job && a.job.enabled !== on);
    if (jobs.length === 0) return;
    const flip = (to: boolean): Promise<unknown> => Promise.all(jobs.map((a) => api.setCronEnabled(a.job!.id, to)));
    if (!(await act(() => flip(on)))) return;
    const what = jobs.length === 1 ? titleOf(jobs[0]!.name) : `${jobs.length} blobs`;
    toast.success(`${on ? "Resumed" : "Paused"} ${what}`, { action: { label: "Undo", run: () => void act(() => flip(!on)) } });
  };

  /** Run its schedule's prompt now: a toast that says how the run went once it has, not that it began. */
  const runNow = (a: AgentInfo): void => {
    const title = titleOf(a.name);
    setRunning((was) => new Set([...was, a.name]));
    const work = api.runAgent(a.name).then((r) => {
      if (!r.ok) throw new Error(r.error ?? "the run did not finish");
      return r;
    });
    // Read again soon, so its row turns Working while the run goes on.
    window.setTimeout(() => void load(), 600);
    void toast
      .promise(work, { pending: `Running ${title}`, success: `${title} ran`, error: `${title} failed` })
      .catch(() => undefined)
      .finally(() => {
        setRunning((was) => new Set([...was].filter((n) => n !== a.name)));
        void load();
        onChanged();
      });
  };

  const remove = (which: readonly AgentInfo[]): void => {
    void act(() => Promise.all(which.map((a) => api.deleteAgent(a.name)))).then((ok) => {
      if (!ok) return;
      choice.clear();
      if (shown !== null && which.some((a) => a.name === shown)) setShown(null);
      toast.success(which.length === 1 ? `Deleted ${titleOf(which[0]!.name)}` : `Deleted ${which.length} blobs`, { description: which.length === 1 ? "Its thread stays as a chat." : "Their threads stay as chats." });
    });
  };

  const openFile = (path: string): void => {
    window.location.hash = hrefFor({ name: "files", path });
  };
  const isBlob = (id: string): boolean => ids.includes(id);
  const byName = (id: string): AgentInfo | undefined => all.find((a) => a.name === id);
  useListKeys({
    ids: keyIds,
    current,
    setCurrent,
    list,
    enabled: !(mode === "page" && shownView) && editing === null && open !== "new",
    onOpen: (id) => (isBlob(id) ? setShown(id) : openFile(id)),
    onPreview: (id) => (isBlob(id) ? setShown((was) => (was === id ? null : id)) : openFile(id)),
    onChoose: (id, extend) => isBlob(id) && choice.toggle(id, extend),
    onExtend: (to, from) => isBlob(to) && isBlob(from) && choice.extend(to, from),
    onChooseAll: choice.all,
    onEscape: () => {
      if (shown !== null) {
        setShown(null);
        return true;
      }
      if (choice.chosen.size > 0) {
        choice.clear();
        return true;
      }
      return false;
    },
    onEdit: (id) => setEditing(byName(id) ?? null),
    verbs: { o: (id) => isBlob(id) && onOpen(id) },
  });

  const chosen = all.filter((a) => choice.chosen.has(a.name));
  const state = listState(agents !== null, all.length + invalid.length, rows.length + unreadable.length);
  /** Out of the search, onto the list: the row the keys were on, which stays theirs. */
  const toFocus = (): void => {
    const row = list.current?.querySelector<HTMLElement>("[data-row-main][tabindex='0']");
    const id = row?.closest<HTMLElement>("[data-row-id]")?.dataset.rowId;
    if (!row || !id) return;
    setCurrent(id);
    row.focus();
  };
  const newBlob = (
    <button type="button" className="btn btn--primary" onClick={() => onOpen("new")}>
      New blob
    </button>
  );

  const bar = <PageBar title="Blobs" {...(agents ? { count: agents.length + invalid.length } : {})} search={{ value: query, onChange: setQuery, noun: "blobs", onEscape: toFocus }} primary={newBlob} />;

  // Only the verbs that apply, the one that applies to more of them first.
  const pausable = chosen.filter((a) => a.job?.enabled);
  const resumable = chosen.filter((a) => a.job && !a.job.enabled);
  const bulkVerbs = [
    pausable.length > 0 && { n: pausable.length, el: <button key="pause" type="button" className="btn btn--sm" disabled={busy} onClick={() => void setOn(chosen, false)}>Pause</button> },
    resumable.length > 0 && { n: resumable.length, el: <button key="resume" type="button" className="btn btn--sm" disabled={busy} onClick={() => void setOn(chosen, true)}>Resume</button> },
  ]
    .filter((v): v is { n: number; el: ReactElement } => Boolean(v))
    .sort((a, b) => b.n - a.n)
    .map((v) => v.el);
  const filterRow =
    chosen.length > 0 ? (
      <BulkBar count={chosen.length} noun={{ one: "blob", many: "blobs" }} onClear={choice.clear}>
        {bulkVerbs}
        <ConfirmButton
          label="Delete"
          confirmLabel={chosen.length === 1 ? "Delete for good" : `Delete all ${chosen.length}`}
          text={`Delete ${chosen.length === 1 ? titleOf(chosen[0]!.name) : `${chosen.length} blobs`}? ${chosen.length === 1 ? "Its thread stays as a chat." : "Their threads stay as chats."}`}
          disabled={busy}
          onConfirm={() => remove(chosen)}
        />
      </BulkBar>
    ) : (
      all.length + invalid.length > 0 && <FilterBar chips={{ options: chips, value: filter, onChange: setFilter, label: "Show" }} {...(mode === "beside" ? { tail: "Ask KOS for a new one in any chat" } : {})} />
    );

  const paneBlob = shownView?.blob;
  return (
    <div className="agents">
      {error && <p className="ops-alert ops-alert--err">{error}</p>}
      <ListLayout
        bar={bar}
        filter={filterRow}
        mode={mode}
        pane={
          shownView &&
          paneBlob && (
            <BlobPane
              view={shownView}
              busy={busy}
              running={running.has(paneBlob.name)}
              onClose={close}
              onOpenChat={() => onOpen(paneBlob.name)}
              onRun={() => runNow(paneBlob)}
              onSetOn={(on) => void setOn([paneBlob], on)}
              onEdit={() => setEditing(paneBlob)}
              onDelete={() => remove([paneBlob])}
              onTrust={() => act(() => api.trustChat(paneBlob.conversationId)).then(() => undefined)}
            />
          )
        }
      >
        <div ref={list} className="agents-rows">
          {state === "loading" && <RowsLoading label="Blobs" />}
          {state === "empty" && (
            <EmptyState title="No blobs yet" action={newBlob}>
              A blob is a helper that looks after one thing for you, such as a weekly recap or watching a price, on a schedule or when asked. Ask KOS for one in a chat, or make one here.
            </EmptyState>
          )}
          {state === "no-match" && (
            <EmptyState
              query={{
                noun: "blobs",
                words: query,
                onClear: () => {
                  setQuery("");
                  setFilter("all");
                },
              }}
            />
          )}
          {rows.length > 0 && (
            <RowGroup title="Yours" count={rows.length}>
              {rows.map((v) => (
                <BlobRow
                  key={v.blob.name}
                  view={v}
                  open={v.blob.name === shown}
                  chosen={choice.chosen.has(v.blob.name)}
                  current={v.blob.name === (current !== null && keyIds.includes(current) ? current : keyIds[0])}
                  busy={busy || running.has(v.blob.name)}
                  onOpen={(id) => {
                    setCurrent(id);
                    setShown(id);
                  }}
                  onChoose={choice.toggle}
                  onOpenChat={() => onOpen(v.blob.name)}
                  onRun={() => runNow(v.blob)}
                  onSetOn={(on) => void setOn([v.blob], on)}
                />
              ))}
            </RowGroup>
          )}
          {unreadable.length > 0 && (
            <RowGroup title="Can't be read" count={unreadable.length}>
              {unreadable.map((bad) => (
                <Row
                  key={bad.path}
                  id={bad.path}
                  title={bad.name}
                  label={`${bad.name}: open the file`}
                  lead={<span aria-hidden="true">!</span>}
                  tone="warn"
                  meta={[`Does not read as a blob: ${bad.reason}`]}
                  current={bad.path === current}
                  onOpen={(id) => {
                    setCurrent(id);
                    openFile(id);
                  }}
                />
              ))}
            </RowGroup>
          )}
        </div>
      </ListLayout>

      {/* A drawer, as the schedule editor has: the list stays beside it. */}
      <Drawer open={open === "new"} title="New blob" subtitle="A helper that looks after one thing for you" wide onClose={() => onOpen()}>
        <AgentEditor
          onSaved={(agent) => {
            toast.success(`Made ${titleOf(agent.name)}`);
            onChanged();
            onOpen(agent.name);
          }}
          onCancel={() => onOpen()}
        />
      </Drawer>
      <Drawer open={editing !== null} title={editing ? `Edit ${titleOf(editing.name)}` : "Edit"} subtitle="What you save, it follows from its next run" wide onClose={() => setEditing(null)}>
        {editing && (
          <AgentEditor
            initial={editing}
            onSaved={(saved) => {
              setEditing(null);
              void load();
              onChanged();
              toast.success(`Saved ${titleOf(saved.name)}`);
            }}
            onCancel={() => setEditing(null)}
          />
        )}
      </Drawer>
    </div>
  );
}

interface BlobRowProps {
  view: BlobView;
  open: boolean;
  chosen: boolean;
  current: boolean;
  busy: boolean;
  onOpen: (id: string) => void;
  onChoose: (id: string, extend?: boolean) => void;
  onOpenChat: () => void;
  onRun: () => void;
  onSetOn: (on: boolean) => void;
}

/** A blob as a row: its face, what it does and when, its live state and when it last ran; its verbs under the pointer. */
function BlobRow({ view, open, chosen, current, busy, onOpen, onChoose, onOpenChat, onRun, onSetOn }: BlobRowProps): ReactElement {
  const a = view.blob;
  const title = titleOf(a.name);
  const chip = blobChip(view.state);
  const paused = view.state === "paused" || Boolean(a.job && !a.job.enabled);
  const at = rowTime(view);
  return (
    <Row
      id={a.name}
      label={title}
      title={
        <>
          <span className="list-row-title-text">{title}</span>
          {a.thread?.unread && <span className="unread-dot" aria-label="unread" />}
        </>
      }
      lead={<Face seed={a.name} look={a.face ?? {}} size={30} mood={moodOf(a.thread?.activity, { paused })} label="" />}
      bareLead
      meta={[a.description, runsWhen(a)]}
      status={chip && <StatusChip tone={chip.tone} word={chip.word} quiet />}
      time={at !== null ? <When at={at} /> : ""}
      actions={
        <>
          <IconButton tone="bare" label={`Open ${title}'s chat`} onClick={onOpenChat}>
            <ChatIcon size={14} />
          </IconButton>
          {a.job && (
            <IconButton tone="bare" label={`Run ${title} now`} disabled={busy} onClick={onRun}>
              <PlayIcon size={13} title="" />
            </IconButton>
          )}
          {a.job && (
            <IconButton tone="bare" label={paused ? `Resume ${title}'s schedule` : `Pause ${title}'s schedule`} disabled={busy} onClick={() => onSetOn(paused)}>
              {paused ? <ResumeIcon size={13} title="" /> : <PauseIcon size={13} title="" />}
            </IconButton>
          )}
        </>
      }
      open={open}
      chosen={chosen}
      current={current}
      onOpen={onOpen}
      onChoose={onChoose}
    />
  );
}

interface BlobPaneProps {
  view: BlobView;
  busy: boolean;
  /** A run asked for here, not yet answered. */
  running: boolean;
  onClose: () => void;
  onOpenChat: () => void;
  onRun: () => void;
  onSetOn: (on: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
  onTrust: () => Promise<void>;
}

/** The Last run fact: when, and that it failed when it did. */
function lastRunFact(last: LastRun | null): ReactElement | string {
  if (!last) return lastRunWords(null);
  if (last.at === null) return last.failed ? "Failed" : lastRunWords(null);
  return last.failed ? (
    <>
      <When at={last.at} /> · failed
    </>
  ) : (
    <When at={last.at} />
  );
}

/** What a row opens: what it is doing now, its schedule and reach, its last runs, and what can be done with it. */
function BlobPane({ view, busy, running, onClose, onOpenChat, onRun, onSetOn, onEdit, onDelete, onTrust }: BlobPaneProps): ReactElement {
  const { blob: a, job, last, state } = view;
  const title = titleOf(a.name);
  const paused = Boolean(a.job && !a.job.enabled);
  const chip = blobChip(state);
  const runs = job?.lastRuns ?? [];
  const facts = [
    { label: "Schedule", value: a.job ? scheduleWords(a.job.schedule) : "When asked" },
    ...(a.job ? [{ label: "Next", value: a.job.nextRunAt ? momentWords(a.job.nextRunAt) : paused ? "When it is resumed" : "On its schedule" }] : []),
    ...(a.job ? [{ label: "Last run", value: lastRunFact(last) }] : []),
    { label: "Reports", value: a.report === "always" ? "Each run, to you" : "When it has news" },
    { label: "Model", value: a.task === "cheap" ? "Cheap model" : "Thinking model" },
  ];
  return (
    <DetailPane
      title={title}
      mark={<Face seed={a.name} look={a.face ?? {}} size={36} mood={moodOf(a.thread?.activity, { paused })} label="" />}
      sub={a.description}
      // One state, the row's: what asks for attention, else On while its schedule runs.
      pill={chip ? <StatusChip tone={chip.tone} word={chip.word} quiet /> : a.job && <StatusPill state="on" />}
      {...(chip ? { status: chip } : {})}
      backLabel="Blobs"
      onClose={onClose}
      primary={
        <>
          {a.job && (
            <button type="button" className="btn" disabled={busy || running} onClick={onRun}>
              {running ? "Running…" : "Run now"}
            </button>
          )}
          <button type="button" className="btn btn--primary" onClick={onOpenChat}>
            Open its chat
          </button>
        </>
      }
      actions={
        <>
          {a.job && (
            <button type="button" className="btn" disabled={busy} onClick={() => onSetOn(paused)}>
              {paused ? "Resume" : "Pause"}
            </button>
          )}
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={onEdit}>
            Edit
          </button>
        </>
      }
      menu={[...(a.job ? [{ label: paused ? "Resume" : "Pause", act: () => onSetOn(paused) }] : []), { label: "Edit", act: onEdit }]}
      danger={
        <>
          <span>Delete takes it away for good; its thread stays as a chat.</span>
          <ConfirmButton label="Delete" confirmLabel="Delete for good" text={`Delete ${title}? Its thread stays as a chat.`} disabled={busy} onConfirm={onDelete} />
        </>
      }
    >
      <PaneSection label="Now">
        <p className={`blob-now is-${state}`}>{nowLine(a, state, last)}</p>
        {/* Its history is its memory, so its taint stays with it until you trust it again. */}
        <ChatFlags key={a.conversationId} tainted={a.thread?.tainted} onTrust={onTrust} />
      </PaneSection>
      <PaneSection>
        <Facts facts={facts} />
      </PaneSection>
      <PaneSection label="Reach">
        <div className="tags">
          {a.tools?.length ? (
            groupsOf(a.tools).map((g) => (
              <Tag key={g.name} title={`${g.line} (${g.families.join(", ")})`}>
                {g.name}
              </Tag>
            ))
          ) : (
            <Tag title="Every tool KOS has">Everything KOS can do</Tag>
          )}
          <Tag title={a.memory === "own" ? "What it remembers is its own" : "It shares memory with the project it is in, or the global pool"}>{a.memory === "own" ? "Own memory" : "Shared memory"}</Tag>
        </div>
      </PaneSection>
      {a.job && (
        <PaneSection label="Last runs">
          {runs.length === 0 ? (
            <EmptyState variant="inline">It has not run yet.</EmptyState>
          ) : (
            <RowGroup bare label="Last runs">
              {runs.slice(0, 5).map((r) => {
                const failed = stateOfRun(r.status) === "failed";
                return (
                  <Row
                    key={r.id}
                    id={String(r.id)}
                    title={momentWords(r.startedAt)}
                    meta={failed && r.error ? [errorWords(r.error)] : []}
                    status={<StatusPill state={stateOfRun(r.status)} />}
                    time={r.durationMs ? tookWords(r.durationMs) : ""}
                  />
                );
              })}
            </RowGroup>
          )}
        </PaneSection>
      )}
    </DetailPane>
  );
}
