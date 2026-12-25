import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { BulkBar, ChatFlags, ChatIcon, type ChipOption, Count, DetailPane, EditIcon, EmptyState, Explain, Face, Facts, FilterBar, heldItems, IconButton, ListLayout, listState, moodOf, PageBar, PaneSection, PauseIcon, PlayIcon, ResumeIcon, Row, RowGroup, RowsLoading, StatusChip, StatusPill, Tag, toast, useChoice, useHeldMenu, useListKeys, usePaneMode, When } from "@kos/kit";
import { errorWords, momentWords, stateOfRun } from "@kos/shared";

import { AgentEditor, titleOf } from "./AgentEditor.js";
import { api, type AgentInfo, type CronJob, type InvalidAgent } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { lastRunFact, useRunNow } from "./blobparts.js";
import { blobChip, blobStateOf, capWords, cronsById, lastRunOf, nowLine, STATE_RANK, tookWords, type BlobState, type LastRun } from "./blobstate.js";
import { Drawer } from "./Drawer.js";
import { useHashParam, withParams } from "./hashparams.js";
import { ConfirmButton, ConfirmRow } from "./kit.js";
import { closeTo, onFreeLayer, replaceHash } from "./navhistory.js";
import { hrefFor } from "./routes.js";
import { scheduleWords } from "./schedule.js";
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

export function viewOf(a: AgentInfo, crons: ReadonlyMap<number, CronJob>): BlobView {
  const job = a.job ? crons.get(a.job.id) : undefined;
  const last = lastRunOf(a, job);
  return { blob: a, job, last, state: blobStateOf(a, last, job) };
}

/** Why a promise was turned down, in words. */
const reasonOf = (r: PromiseRejectedResult): string => (r.reason instanceof Error ? r.reason.message : String(r.reason));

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
 * A phone row's time, its only one: when it last did something, else when it
 * next runs (said "in 6d", so it reads as to come), else none.
 */
export function phoneRowTime(v: BlobView): number | null {
  const last = rowTime(v) ?? (v.blob.thread?.lastSaid ? v.blob.thread.updatedAt : null);
  if (last !== null) return last;
  const next = v.job?.nextRunAt ?? v.blob.job?.nextRunAt ?? null;
  return next !== null && v.blob.job?.enabled ? next : null;
}

/**
 * The last listing, kept across mounts: coming back from a blob's page shows
 * what it last showed, and the fetch refreshes it in place.
 */
let remembered: { agents: AgentInfo[]; invalid: InvalidAgent[] } | null = null;

export function AgentsPage({ open, onOpen, onChanged, crons = [] }: AgentsPageProps): ReactElement {
  /** The new blob's drawer shut: back to the list's address, the entry it came from where it did. */
  const shutNew = (): void => closeTo(hrefFor({ name: "blobs" }));
  const [agents, setAgents] = useState<AgentInfo[] | null>(remembered?.agents ?? null);
  const [invalid, setInvalid] = useState<InvalidAgent[]>(remembered?.invalid ?? []);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<BlobFilter>("all");
  const [query, setQuery] = useState("");
  /** The blob in the pane: in the address too (`?open=`), so Back from its chat brings the pane back. */
  const [openParam] = useHashParam("open");
  const [shown, setShown] = useState<string | null>(openParam ?? null);
  useEffect(() => {
    if (openParam !== undefined) setShown(openParam);
  }, [openParam]);
  /** Where the keys are. */
  const [current, setCurrent] = useState<string | null>(null);
  const [editing, setEditing] = useState<AgentInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const busyNow = useRef(false);
  busyNow.current = busy;
  /** An Undo pressed while something else is going: it runs as soon as that is done, not never. */
  const queued = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (busy || !queued.current) return;
    const next = queued.current;
    queued.current = null;
    next();
  }, [busy]);
  const whenFree = (work: () => void): void => {
    if (busyNow.current) queued.current = work;
    else work();
  };
  const list = useRef<HTMLDivElement>(null);
  const mode = usePaneMode();
  // Beside the list the address is the truth: Back onto the list's own entry (no `?open=`) shuts the pane it showed.
  // Only the list's own address says so: New blob's (#/blobs/new) has no `?open=` either, and its pane stays for Cancel.
  const hadParam = useRef(openParam);
  const besideList = useRef(false);
  besideList.current = mode === "beside" && open === undefined;
  useEffect(() => {
    const had = hadParam.current;
    hadParam.current = openParam;
    if (openParam === undefined && had !== undefined && besideList.current) setShown(null);
  }, [openParam]);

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

  const { running, run: runNow } = useRunNow(() => {
    void load();
    onChanged();
  });
  const cronMap = useMemo(() => cronsById(crons), [crons]);
  const views = useMemo(() => (agents ?? []).map((a) => viewOf(a, cronMap)).sort(byState), [agents, cronMap]);
  const all = useMemo(() => views.map((v) => v.blob), [views]);
  const rows = useMemo(() => views.filter((v) => blobShown(v, filter, query)), [views, filter, query]);
  // What cannot be read is listed only unfiltered, and under a search only when its name matches.
  const unreadable = useMemo(() => (filter === "all" ? invalid.filter((bad) => matches(`${bad.name} ${bad.path}`, query)) : []), [invalid, filter, query]);
  const ids = useMemo(() => rows.map((v) => v.blob.name), [rows]);
  const keyIds = useMemo(() => [...ids, ...unreadable.map((bad) => bad.path)], [ids, unreadable]);
  const keySet = useMemo(() => new Set(keyIds), [keyIds]);
  const blobSet = useMemo(() => new Set(ids), [ids]);
  /** The row in the tab order: where the keys are, else the first, a blob or an unreadable file. */
  const keyAt = current !== null && keySet.has(current) ? current : (keyIds[0] ?? null);
  const choice = useChoice(ids);
  /** Asked to Select (the bar's menu on a phone): the rows choose on a tap until the choice is cleared. */
  const [selecting, setSelecting] = useState(false);
  const choosing = selecting || choice.chosen.size > 0;
  const clearChoice = choice.clear;
  const stopChoosing = useCallback((): void => {
    setSelecting(false);
    clearChoice();
  }, [clearChoice]);
  const shownView = shown === null ? undefined : views.find((v) => v.blob.name === shown);
  // A blob gone from the list (deleted elsewhere) takes its pane with it.
  useEffect(() => {
    if (shown !== null && agents !== null && !shownView) setShown(null);
  }, [shown, agents, shownView]);
  /** The focus onto a row, once the list is drawn again (after the pane or the search shut, which redraw it). */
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
  // Shut, the pane gives the focus back to the row it showed, as a sheet gives it back to what opened it.
  const close = useCallback(() => {
    if (shown !== null) {
      setCurrent(shown);
      focusRow(shown);
    }
    setShown(null);
  }, [shown, focusRow]);
  /*
   * Over the list or in its place, the pane is somewhere Back returns from: an entry of its own over the list's, which
   * alone says `?open=`, so Back lands on the plain list; left for the blob's chat, the entry stays for Back to come back to.
   */
  const index = open === undefined;
  const layered = index && shownView !== undefined && mode !== "beside";
  useEffect(() => {
    if (layered && window.location.hash !== hrefFor({ name: "blobs" })) replaceHash(hrefFor({ name: "blobs" }));
  }, [layered]);
  useBackCloses(layered, close, { keep: true, stays: shownView !== undefined });
  useEffect(() => {
    if (!index) return;
    const href = shown !== null ? withParams(hrefFor({ name: "blobs" }), { open: shown }) : hrefFor({ name: "blobs" });
    // Shut beside the list on the blob's kept entry (the window widened while it was over it): back onto the list's own, even where the address is the list's already (a row with no address of its own).
    if (shown === null && onFreeLayer()) closeTo(href);
    else if (window.location.hash !== href) replaceHash(href);
  }, [index, shown, layered]);

  // The counts follow the search, so a chip never offers more than it shows.
  const count = (f: BlobFilter): number => views.filter((v) => blobShown(v, f, query)).length;
  const allCount = count("all") + (filter === "all" ? unreadable.length : invalid.filter((bad) => matches(`${bad.name} ${bad.path}`, query)).length);
  const chips: ChipOption<BlobFilter>[] = [
    ["all", <>All <Count n={allCount} said={agents !== null && allCount === agents.length + invalid.length} /></>],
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

  /**
   * Pause or resume blobs' schedules, each on its own: those that flipped are
   * said, with Undo for just them, and any that failed are said with why.
   */
  const setOn = async (which: readonly AgentInfo[], on: boolean, undoable = true): Promise<void> => {
    // Undo flips back exactly those that flipped, whatever the list read of them before.
    const jobs = undoable ? which.filter((a) => a.job && a.job.enabled !== on) : which.filter((a) => a.job);
    if (jobs.length === 0) return;
    setBusy(true);
    const results = await Promise.allSettled(jobs.map((a) => api.setCronEnabled(a.job!.id, on)));
    setBusy(false);
    void load();
    onChanged();
    const flipped = jobs.filter((_, i) => results[i]!.status === "fulfilled");
    const failed = results.filter((x): x is PromiseRejectedResult => x.status === "rejected");
    const verb = on ? "Resumed" : "Paused";
    if (flipped.length === 0) {
      toast.error(capWords(reasonOf(failed[0]!)));
      return;
    }
    const undo = undoable ? { action: { label: "Undo", run: () => whenFree(() => void setOn(flipped, !on, false)) } } : {};
    if (failed.length === 0) {
      toast.success(`${verb} ${flipped.length === 1 ? titleOf(flipped[0]!.name) : `${flipped.length} blobs`}`, undo);
      return;
    }
    toast.warning(`${verb} ${flipped.length} of ${jobs.length}; ${failed.length} failed`, { ...undo, description: capWords(errorWords(reasonOf(failed[0]!))) });
  };

  /** Delete each on its own: how many went is said, and those that did not stay chosen, with why. */
  const remove = (which: readonly AgentInfo[]): void => {
    setBusy(true);
    void Promise.allSettled(which.map((a) => api.deleteAgent(a.name))).then((results) => {
      setBusy(false);
      void load();
      onChanged();
      const gone = which.filter((_, i) => results[i]!.status === "fulfilled");
      const failed = results.filter((x): x is PromiseRejectedResult => x.status === "rejected");
      if (shown !== null && gone.some((a) => a.name === shown)) setShown(null);
      if (gone.length === 0) {
        toast.error(capWords(reasonOf(failed[0]!)));
        return;
      }
      const stays = gone.length === 1 ? "Its thread stays as a chat." : "Their threads stay as chats.";
      if (failed.length === 0) {
        toast.success(gone.length === 1 ? `Deleted ${titleOf(gone[0]!.name)}` : `Deleted ${gone.length} blobs`, { description: stays });
        return;
      }
      toast.warning(`Deleted ${gone.length} of ${which.length}; ${failed.length} failed`, { description: `${capWords(errorWords(reasonOf(failed[0]!)))} ${stays}` });
    });
  };

  const openFile = (path: string): void => {
    window.location.hash = hrefFor({ name: "files", path });
  };
  const isBlob = (id: string): boolean => blobSet.has(id);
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
        close();
        return true;
      }
      if (choosing) {
        stopChoosing();
        return true;
      }
      return false;
    },
    onEdit: (id) => setEditing(byName(id) ?? null),
    verbs: { o: (id) => isBlob(id) && onOpen(id) },
  });

  // The rows' verbs, the same functions every render, so a row redraws only when what it shows changes.
  const latestActs = useRef<RowActs | null>(null);
  latestActs.current = {
    open: (id) => {
      setCurrent(id);
      setShown(id);
    },
    focus: setCurrent,
    openChat: (id) => onOpen(id),
    run: runNow,
    setOn: (id, on) => {
      const a = byName(id);
      if (a) void setOn([a], on);
    },
  };
  // A finger's long press on a blob: its hover's and its pane's verbs and the list's Select, by the same calls.
  const held = useHeldMenu((id) => {
    const a = byName(id);
    if (!a) return undefined;
    const paused = a.job ? !a.job.enabled : false;
    return {
      label: titleOf(a.name),
      items: heldItems(
        [
          { label: "Open", act: () => latestActs.current?.open(id) },
          { label: "Run now", act: () => runNow(id), disabled: busy || running.has(id) },
          { label: "Open its chat", act: () => onOpen(id) },
          a.job && { label: paused ? "Resume" : "Pause", act: () => void setOn([a], paused) },
          { label: "Edit", act: () => setEditing(a) },
        ],
        { select: () => choice.toggle(id) },
      ),
      rows: <ConfirmRow label="Delete" confirmLabel="Delete for good" text={`Delete ${titleOf(a.name)}? Its thread stays as a chat.`} onConfirm={() => remove([a])} onDone={() => held.close()} />,
    };
  });
  const rowActs = useMemo<RowActs>(
    () => ({
      hold: (id, at) => held.onHold(id, at),
      open: (id) => latestActs.current?.open(id),
      focus: (id) => latestActs.current?.focus(id),
      openChat: (id) => latestActs.current?.openChat(id),
      run: (id) => latestActs.current?.run(id),
      setOn: (id, on) => latestActs.current?.setOn(id, on),
    }),
    [],
  );

  const chosen = all.filter((a) => choice.chosen.has(a.name));
  const state = listState(agents !== null, all.length + invalid.length, rows.length + unreadable.length);
  /** Out of the search, onto the list once it is drawn again: the row the keys were on, which stays theirs. */
  const toFocus = (): void => {
    if (keyAt !== null) setCurrent(keyAt);
    focusRow(keyAt);
  };
  const newBlob = (
    <button type="button" className="btn btn--primary" onClick={() => onOpen("new")}>
      New blob
    </button>
  );

  const narrow = mode === "page";
  const bar = (
    <PageBar
      title="Blobs"
      {...(agents ? { count: agents.length + invalid.length } : {})}
      search={{ value: query, onChange: setQuery, noun: "blobs", onEscape: toFocus }}
      primary={newBlob}
      // On a phone there is no pointer to Cmd-press with: Select, or a long press on a row, starts choosing.
      {...(narrow && rows.length > 0 ? { menu: [{ label: "Select", act: () => setSelecting(true) }] } : {})}
    />
  );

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
    choosing ? (
      <BulkBar count={chosen.length} noun={{ one: "blob", many: "blobs" }} onClear={stopChoosing}>
        {bulkVerbs}
        <ConfirmButton
          label="Delete"
          title={chosen.some((a) => running.has(a.name)) ? "Wait for the run to finish" : undefined}
          confirmLabel={chosen.length === 1 ? "Delete for good" : `Delete all ${chosen.length}`}
          text={`Delete ${chosen.length === 1 ? titleOf(chosen[0]!.name) : `${chosen.length} blobs`}? ${chosen.length === 1 ? "Its thread stays as a chat." : "Their threads stay as chats."}`}
          disabled={busy || chosen.length === 0 || chosen.some((a) => running.has(a.name))}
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
              onRun={() => runNow(paneBlob.name)}
              onSetOn={(on) => void setOn([paneBlob], on)}
              onEdit={() => setEditing(paneBlob)}
              onDelete={() => remove([paneBlob])}
              onTrust={() => act(() => api.trustChat(paneBlob.conversationId)).then(() => undefined)}
            />
          )
        }
      >
        <div ref={list} className="agents-rows" tabIndex={-1}>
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
                <BlobRow key={v.blob.name} view={v} narrow={narrow} open={v.blob.name === shown} chosen={choice.chosen.has(v.blob.name)} choosing={choosing} current={v.blob.name === keyAt} busy={busy || running.has(v.blob.name)} acts={rowActs} onChoose={choice.toggle} />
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
                  current={bad.path === keyAt}
                  onFocus={setCurrent}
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
      {held.menu}

      {/* A drawer, as the schedule editor has: the list stays beside it. */}
      {/* Opened by its address (#/blobs/new): shut by going back to the list's, made in place of it, so Back never comes back to it. */}
      <Drawer open={open === "new"} title="New blob" subtitle={<Explain>A helper that looks after one thing for you</Explain>} wide backCloses={false} onClose={shutNew}>
        <AgentEditor
          onSaved={(agent) => {
            toast.success(`Made ${titleOf(agent.name)}`);
            onChanged();
            replaceHash(hrefFor({ name: "blobs", blob: agent.name }));
          }}
          onCancel={shutNew}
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

/** What a row does, by the blob's name: the page's verbs, kept the same across renders. */
interface RowActs {
  open: (id: string) => void;
  focus: (id: string) => void;
  openChat: (id: string) => void;
  run: (id: string) => void;
  setOn: (id: string, on: boolean) => void;
  hold?: (id: string, at: { x: number; y: number }) => void;
}

interface BlobRowProps {
  view: BlobView;
  /** A phone's row: when it runs under its name, not what it is for. */
  narrow: boolean;
  open: boolean;
  chosen: boolean;
  choosing: boolean;
  current: boolean;
  busy: boolean;
  acts: RowActs;
  onChoose: (id: string, extend?: boolean) => void;
}

/** A blob as a row: its face, what it does and when, its live state and when it last ran; its verbs under the pointer. */
const BlobRow = memo(function BlobRow({ view, narrow, open, chosen, choosing, current, busy, acts, onChoose }: BlobRowProps): ReactElement {
  const a = view.blob;
  const title = titleOf(a.name);
  const chip = blobChip(view.state);
  const paused = view.state === "paused" || Boolean(a.job && !a.job.enabled);
  const at = narrow ? phoneRowTime(view) : rowTime(view);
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
      // A phone's line is too short for both: when it runs is what tells one blob's row from another's; what it is for is in its page, paused in its pill.
      meta={narrow ? [a.job ? scheduleWords(a.job.schedule) : runsWhen(a)] : [a.description, runsWhen(a)]}
      status={chip && <StatusChip tone={chip.tone} word={chip.word} quiet />}
      time={at !== null ? <When at={at} /> : ""}
      actions={
        <>
          <IconButton tone="bare" label={`Open ${title}'s chat`} onClick={() => acts.openChat(a.name)}>
            <ChatIcon size={14} />
          </IconButton>
          {a.job && (
            <IconButton tone="bare" label={`Run ${title} now`} disabled={busy} onClick={() => acts.run(a.name)}>
              <PlayIcon size={13} title="" />
            </IconButton>
          )}
          {a.job && (
            <IconButton tone="bare" label={paused ? `Resume ${title}'s schedule` : `Pause ${title}'s schedule`} disabled={busy} onClick={() => acts.setOn(a.name, paused)}>
              {paused ? <ResumeIcon size={13} title="" /> : <PauseIcon size={13} title="" />}
            </IconButton>
          )}
        </>
      }
      open={open}
      {...(acts.hold ? { onHold: acts.hold } : {})}
      chosen={chosen}
      choosing={choosing}
      current={current}
      onOpen={acts.open}
      onFocus={acts.focus}
      onChoose={onChoose}
    />
  );
});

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
      headActs={
        <IconButton tone="bare" label={`Edit ${title}`} disabled={busy} onClick={onEdit}>
          <EditIcon size={14} title="" />
        </IconButton>
      }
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
        </>
      }
      menu={[...(a.job ? [{ label: paused ? "Resume" : "Pause", act: () => onSetOn(paused) }] : []), { label: "Edit", act: onEdit }]}
      danger={
        <>
          <span>Delete takes it away for good; its thread stays as a chat.</span>
          <ConfirmButton label="Delete" confirmLabel="Delete for good" text={`Delete ${title}? Its thread stays as a chat.`} disabled={busy || running} {...(running ? { title: "Wait for the run to finish" } : {})} onConfirm={onDelete} />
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
