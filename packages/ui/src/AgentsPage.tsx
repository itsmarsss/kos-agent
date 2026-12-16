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
  Row,
  RowGroup,
  StatusChip,
  StatusPill,
  Tag,
  toast,
  useChoice,
  useListKeys,
  usePaneMode,
  When,
  type ChipOption,
  type StatusTone,
} from "@kos/kit";
import { errorWords, formatDuration, momentWords, stateOfRun, timeWords } from "@kos/shared";

import { AgentEditor, titleOf } from "./AgentEditor.js";
import { api, type AgentInfo, type CronJob, type InvalidAgent } from "./api.js";
import { useBackCloses } from "./backcloses.js";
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
 * and at the right whether it is working, waiting on the owner or off. A row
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

/** A line of markdown as the words alone: no emphasis marks, no code ticks, no heading hashes. */
function plain(text: string): string {
  return text.replace(/[*_`]+/g, "").replace(/^#+\s*/gm, "").replace(/\s+/g, " ").trim();
}

/** One line on what it is up to: doing now beats said last. */
export function upTo(a: AgentInfo): string {
  // A host from before the list said what an agent was up to sends no thread.
  const t = a.thread ?? { activity: "idle" as const, lastSaid: null, updatedAt: a.updatedAt, unread: false, id: a.conversationId };
  if (t.activity === "working") return "Working now…";
  if (t.activity === "needs-you") return "Waiting on you";
  if (t.activity === "error") return `Its last turn failed${t.lastError ? `: ${errorWords(t.lastError)}` : ""}`;
  // Its schedule's last run, judged by its steps: a reply of "Done." over steps that all failed is no news to quote.
  const run = a.job?.lastOutcome;
  if (run && stateOfRun(run.status) === "failed") return `Its last run failed: ${errorWords(run.error)}`;
  if (t.lastSaid) return `${run?.status === "partial" ? "With errors: " : ""}“${plain(t.lastSaid)}” · ${timeWords(t.updatedAt)}`;
  return "Nothing said yet";
}

/** When it runs, in a few words: its schedule, or when asked; paused said after. */
export function runsWhen(a: AgentInfo): string {
  if (!a.job) return "When asked";
  return a.job.enabled ? scheduleWords(a.job.schedule) : `${scheduleWords(a.job.schedule)} · paused`;
}

/** Its live state, as the chip at its row's right: only what asks to be seen. */
export function liveState(a: AgentInfo): { tone: StatusTone; word: string } | null {
  const activity = a.thread?.activity;
  if (activity === "working") return { tone: "working", word: "Working" };
  if (activity === "needs-you") return { tone: "needs", word: "Needs you" };
  if (activity === "error" || (a.job?.lastOutcome && stateOfRun(a.job.lastOutcome.status) === "failed")) return { tone: "failed", word: "Failed" };
  if (a.job && !a.job.enabled) return { tone: "off", word: "Off" };
  return null;
}

export type BlobFilter = "all" | "working" | "needs" | "scheduled";

/** Whether a blob passes a filter and the words searched for. */
export function blobShown(a: AgentInfo, filter: BlobFilter, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q && !`${a.name} ${titleOf(a.name)} ${a.description}`.toLowerCase().includes(q)) return false;
  if (filter === "working") return a.thread?.activity === "working";
  if (filter === "needs") return a.thread?.activity === "needs-you";
  if (filter === "scheduled") return Boolean(a.job?.enabled);
  return true;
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

  const all = useMemo(() => agents ?? [], [agents]);
  const rows = useMemo(() => all.filter((a) => blobShown(a, filter, query)), [all, filter, query]);
  const ids = useMemo(() => rows.map((a) => a.name), [rows]);
  const choice = useChoice(ids);
  const blob = shown === null ? undefined : all.find((a) => a.name === shown);
  // A blob gone from the list (deleted elsewhere) takes its pane with it.
  useEffect(() => {
    if (shown !== null && agents !== null && !blob) setShown(null);
  }, [shown, agents, blob]);
  const close = useCallback(() => setShown(null), []);
  // Over the list or in its place, the pane is somewhere Back returns from.
  useBackCloses(blob !== undefined && mode !== "beside", close);

  const count = (f: BlobFilter): number => all.filter((a) => blobShown(a, f, "")).length;
  const chips: ChipOption<BlobFilter>[] = [
    ["all", <>All <Count n={all.length} /></>],
    ["working", <>Working <Count n={count("working")} /></>],
    ["needs", <>Needs you <Count n={count("needs")} /></>],
    ["scheduled", <>On a schedule <Count n={count("scheduled")} /></>],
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

  const runNow = (a: AgentInfo): void => {
    void act(() => api.runAgent(a.name)).then((ok) => {
      if (ok) toast.success(`${titleOf(a.name)} is running`);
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

  const byName = (id: string): AgentInfo | undefined => all.find((a) => a.name === id);
  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: !(mode === "page" && blob) && editing === null && open !== "new",
    onOpen: (id) => setShown(id),
    onPreview: (id) => setShown((was) => (was === id ? null : id)),
    onChoose: (id, extend) => choice.toggle(id, extend),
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
    verbs: { o: (id) => onOpen(id) },
  });

  const chosen = all.filter((a) => choice.chosen.has(a.name));
  const state = listState(agents !== null, all.length + invalid.length, rows.length);

  const bar = (
    <PageBar
      title="Blobs"
      {...(agents ? { count: agents.length } : {})}
      search={{ value: query, onChange: setQuery, noun: "blobs" }}
      primary={
        <button type="button" className="btn btn--primary" onClick={() => onOpen("new")}>
          New blob
        </button>
      }
    />
  );
  const filterRow =
    chosen.length > 0 ? (
      <BulkBar count={chosen.length} noun={{ one: "blob", many: "blobs" }} onClear={choice.clear}>
        {chosen.some((a) => a.job?.enabled) && (
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void setOn(chosen, false)}>
            Pause
          </button>
        )}
        {chosen.some((a) => a.job && !a.job.enabled) && (
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void setOn(chosen, true)}>
            Resume
          </button>
        )}
        <ConfirmButton
          label="Delete"
          confirmLabel={chosen.length === 1 ? "Delete for good" : `Delete all ${chosen.length}`}
          text={`Delete ${chosen.length === 1 ? titleOf(chosen[0]!.name) : `${chosen.length} blobs`}? ${chosen.length === 1 ? "Its thread stays as a chat." : "Their threads stay as chats."}`}
          disabled={busy}
          onConfirm={() => remove(chosen)}
        />
      </BulkBar>
    ) : (
      all.length > 0 && <FilterBar chips={{ options: chips, value: filter, onChange: setFilter, label: "Show" }} {...(mode === "beside" ? { tail: "Ask KOS for a new one in any chat" } : {})} />
    );

  return (
    <div className="agents">
      {error && <p className="ops-alert ops-alert--err">{error}</p>}
      <ListLayout
        bar={bar}
        filter={filterRow}
        mode={mode}
        pane={
          blob && (
            <BlobPane
              blob={blob}
              job={crons.find((c) => c.id === blob.job?.id)}
              busy={busy}
              onClose={close}
              onOpenChat={() => onOpen(blob.name)}
              onRun={() => runNow(blob)}
              onSetOn={(on) => void setOn([blob], on)}
              onEdit={() => setEditing(blob)}
              onDelete={() => remove([blob])}
              onTrust={() => act(() => api.trustChat(blob.conversationId)).then(() => undefined)}
            />
          )
        }
      >
        <div ref={list} className="agents-rows">
          {state === "loading" && <EmptyState loading itemHeight={56} />}
          {state === "empty" && (
            <EmptyState title="No blobs yet">
              A blob is a helper that looks after one thing for you, such as a weekly recap or watching a price, on a schedule or when asked. Ask KOS for one in a chat, or make one with New blob.
            </EmptyState>
          )}
          {state === "no-match" && (
            <EmptyState
              query={{
                noun: "blobs",
                onClear: () => {
                  setQuery("");
                  setFilter("all");
                },
              }}
            />
          )}
          {rows.length > 0 && (
            <RowGroup title="Yours" count={rows.length}>
              {rows.map((a) => (
                <BlobRow
                  key={a.name}
                  blob={a}
                  open={a.name === shown}
                  chosen={choice.chosen.has(a.name)}
                  current={a.name === (current !== null && ids.includes(current) ? current : ids[0])}
                  busy={busy}
                  onOpen={(id) => {
                    setCurrent(id);
                    setShown(id);
                  }}
                  onChoose={choice.toggle}
                  onOpenChat={() => onOpen(a.name)}
                  onRun={() => runNow(a)}
                  onSetOn={(on) => void setOn([a], on)}
                />
              ))}
            </RowGroup>
          )}
          {invalid.length > 0 && (
            <RowGroup title="Can't be read" count={invalid.length}>
              {invalid.map((bad) => (
                <Row
                  key={bad.path}
                  id={bad.path}
                  title={bad.name}
                  label={`${bad.name}: open the file`}
                  lead={<span aria-hidden="true">!</span>}
                  tone="warn"
                  meta={[`Does not read as a blob: ${bad.reason}`]}
                  onOpen={() => {
                    window.location.hash = hrefFor({ name: "files", path: bad.path });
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
  blob: AgentInfo;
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
function BlobRow({ blob: a, open, chosen, current, busy, onOpen, onChoose, onOpenChat, onRun, onSetOn }: BlobRowProps): ReactElement {
  const title = titleOf(a.name);
  const live = liveState(a);
  const paused = Boolean(a.job && !a.job.enabled);
  const working = a.thread?.activity === "working";
  const at = a.job?.lastRunAt ?? a.thread?.updatedAt;
  return (
    <Row
      id={a.name}
      label={title}
      title={
        <>
          <span className="row-title-text">{title}</span>
          {a.thread?.unread && <span className="unread-dot" aria-label="unread" />}
        </>
      }
      lead={<Face seed={a.name} look={a.face ?? {}} size={30} mood={moodOf(a.thread?.activity, { paused })} label="" />}
      bareLead
      meta={[a.description, runsWhen(a)]}
      status={live && <StatusChip tone={live.tone} word={live.word} quiet />}
      time={working ? "now" : at ? <When at={at} /> : ""}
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
            <IconButton tone="bare" label={paused ? `Resume ${title}` : `Pause ${title}`} disabled={busy} onClick={() => onSetOn(paused)}>
              {paused ? <PlayIcon size={13} title="" /> : <PauseIcon size={13} title="" />}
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
  blob: AgentInfo;
  job: CronJob | undefined;
  busy: boolean;
  onClose: () => void;
  onOpenChat: () => void;
  onRun: () => void;
  onSetOn: (on: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
  onTrust: () => Promise<void>;
}

/** What a row opens: what it is doing now, its schedule and reach, its last runs, and what can be done with it. */
function BlobPane({ blob: a, job, busy, onClose, onOpenChat, onRun, onSetOn, onEdit, onDelete, onTrust }: BlobPaneProps): ReactElement {
  const title = titleOf(a.name);
  const paused = Boolean(a.job && !a.job.enabled);
  const live = liveState(a);
  const runs = job?.lastRuns ?? [];
  const facts = [
    { label: "Schedule", value: a.job ? scheduleWords(a.job.schedule) : "When asked" },
    ...(a.job ? [{ label: "Next", value: a.job.nextRunAt ? momentWords(a.job.nextRunAt) : paused ? "When it is on" : "On its schedule" }] : []),
    ...(a.job ? [{ label: "Last run", value: a.job.lastRunAt ? <When at={a.job.lastRunAt} /> : lastRunWords(null) }] : []),
    { label: "Reports", value: a.report === "always" ? "Each run, to you" : "When it has news" },
    { label: "Model", value: a.task === "cheap" ? "Cheap model" : "Thinking model" },
  ];
  return (
    <DetailPane
      title={title}
      mark={<Face seed={a.name} look={a.face ?? {}} size={36} mood={moodOf(a.thread?.activity, { paused })} label="" />}
      sub={a.description}
      pill={a.job && <StatusPill state={paused ? "off" : "on"} />}
      {...(live ? { status: { tone: live.tone, word: live.word } } : {})}
      backLabel="Blobs"
      onClose={onClose}
      primary={
        <>
          {a.job && (
            <button type="button" className="btn" disabled={busy} onClick={onRun}>
              Run now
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
        <p className={`blob-now is-${a.thread?.activity ?? "idle"}`}>{upTo(a)}</p>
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
                    time={r.durationMs ? formatDuration(r.durationMs) : <When at={r.startedAt} />}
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
