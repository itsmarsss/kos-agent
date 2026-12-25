import { useEffect, useState, type ReactElement } from "react";

import { AnimatePresence, m } from "motion/react";
import { Chips, EmptyState, heldItems, HoldMore, listItem, PageBar, Pill, SheetFoot, Tile, useHeldMenu, type HeldMenu, type Tone, useSheetMode } from "@kos/kit";

import { AgentTerminal } from "./AgentTerminal.js";
import { Drawer } from "./Drawer.js";
import { RunsTabs } from "./RunsTabs.js";
import { api, type BuildRecord } from "./api.js";
import { isCoarse } from "./touch.js";

/**
 * What is running inside the workspace.
 *
 * The list answers "is anything happening"; opening one answers "what is it
 * doing", which is the question you have when it looks stuck. The row is
 * deliberately thin: a summary that tried to be a log was neither, showing a
 * dozen truncated lines with no way to read the rest.
 *
 * Not persisted, and should not be: a build belongs to the process running it,
 * so a list that survived a restart would list agents that no longer exist.
 */

/** How each state reads as a pill: the colour a thread's dot has for the same state. */
const TONE: Record<string, Tone> = { running: "accent", waiting: "warn", failed: "danger", done: "ok", stopped: "muted" };

const LABEL: Record<string, string> = {
  running: "working",
  waiting: "waiting on you",
  done: "finished",
  failed: "failed",
  stopped: "stopped",
};

function elapsed(from: number, to: number): string {
  const secs = Math.max(0, Math.round((to - from) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ${secs % 60}s`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function Build({
  build,
  onStop,
  onInterrupt,
  onOpen,
  onAgain,
  onForget,
  held,
}: {
  /** On a phone: the list's held menu, and the build is drawn as the kit's tile, its verbs in that menu. */
  held?: HeldMenu | undefined;
  build: BuildRecord;
  onStop: (id: number) => void;
  onInterrupt: (id: number) => void;
  onOpen: (id: number) => void;
  /** Run the same task in the same folder again. */
  onAgain: (build: BuildRecord) => void;
  /** Remove a finished agent from the list. */
  onForget: (id: number) => void;
}): ReactElement {
  const [now, setNow] = useState(() => Date.now());
  const live = build.status === "running" || build.status === "waiting";

  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);

  if (held) {
    const doing = build.phase && build.phase.phase !== "idle" && live ? `${build.phase.tool ? `preparing ${build.phase.tool}` : build.phase.phase}…` : undefined;
    const quiet = build.quietFor ? `No output for ${Math.round(build.quietFor / 60000)}m` : undefined;
    return (
      <Tile
        id={String(build.id)}
        title={build.dir}
        onOpen={() => onOpen(build.id)}
        held={held.held === String(build.id)}
        className={`build-tile build-tile--${build.status}`}
        lead={<span className="build-tile-dot" data-tone={TONE[build.status] ?? "muted"} aria-hidden="true" />}
        meta={[LABEL[build.status] ?? build.status, build.askedFor > 0 && `asked ${build.askedFor}×`]}
        time={elapsed(build.startedAt, build.endedAt ?? now)}
        {...(quiet ? { note: <span>{quiet}</span>, tone: "warn" as const } : (doing ?? build.latest) ? { note: <span>{doing ?? build.latest}</span> } : {})}
      >
        <HoldMore id={String(build.id)} name={build.dir} menu={held} />
      </Tile>
    );
  }
  return (
    // The whole card opens it. The card was inert except for one button on
    // it, which is not how anything else in the app behaves.
    <article
      className={`agent agent--${build.status}`}
      onClick={() => onOpen(build.id)}
    >
      <header className="agent-head">
        <span className="agent-toggle">
          <span className="agent-dir">{build.dir}</span>
          <Pill tone={TONE[build.status] ?? "muted"}>{LABEL[build.status] ?? build.status}</Pill>
        </span>
        <span className="agent-time">
          {elapsed(build.startedAt, build.endedAt ?? now)}
        </span>
        {live && (
          <>
            <button
              type="button"
              className="btn"
              title="Stop what it is doing now, but keep it going so you can redirect it"
              onClick={(e) => {
                e.stopPropagation();
                onInterrupt(build.id);
              }}
            >
              Interrupt
            </button>
            <button
              type="button"
              className="btn btn--danger"
              onClick={(e) => {
                e.stopPropagation();
                onStop(build.id);
              }}
            >
              Stop
            </button>
          </>
        )}
        {!live && (
          <>
            <button
              type="button"
              className="btn"
              title="Run the same task in the same folder again"
              onClick={(e) => {
                e.stopPropagation();
                onAgain(build);
              }}
            >
              Again
            </button>
            <button
              type="button"
              className="btn btn--danger"
              title="Remove it from this list. The files it wrote stay."
              onClick={(e) => {
                e.stopPropagation();
                onForget(build.id);
              }}
            >
              Forget
            </button>
          </>
        )}
      </header>

      <p className="agent-latest">
        {build.phase && build.phase.phase !== "idle" && live ? (
          <span className="agent-doing">
            <span className="term-spin">●</span>{" "}
            {build.phase.tool
              ? `preparing ${build.phase.tool}`
              : build.phase.phase}
            …
          </span>
        ) : null}
        {build.latest}
      </p>

      {/* Thinking and wedged look identical from outside: both say running and
          produce nothing. Silence for minutes is worth naming. */}
      {build.quietFor ? (
        <p className="agent-quiet">
          No output for {Math.round(build.quietFor / 60000)}m. It may be working
          on something long, or it may be stuck — open it to see, or stop it.
        </p>
      ) : null}

      {build.askedFor > 0 && (
        <p className="agent-asked">
          Asked you {build.askedFor} time{build.askedFor === 1 ? "" : "s"}
        </p>
      )}
    </article>
  );
}

export function BuildsPage({
  onDecide,
  deciding,
  /** Opened straight from a link or a search result. */
  openId,
}: {
  onDecide: (pendingId: number, approved: boolean, remember?: boolean, code?: string) => void;
  deciding: ReadonlySet<number>;
  openId?: number;
}): ReactElement {
  const [builds, setBuilds] = useState<BuildRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The build being read as a terminal, if any. */
  const [reading, setReading] = useState<number | null>(openId ?? null);
  const [starting, setStarting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ dir: "", task: "" });
  const [folders, setFolders] = useState<string[]>([]);

  useEffect(() => {
    if (!starting || folders.length > 0) return;
    void api
      .folders()
      .then((r) => setFolders(r.folders))
      .catch(() => setFolders([]));
  }, [starting, folders.length]);

  // Following a link to a different agent opens that one.
  useEffect(() => {
    if (openId !== undefined) setReading(openId);
  }, [openId]);

  const load = (): void => {
    void api
      .builds()
      .then((r) => {
        setBuilds(r.builds);
        setError(null);
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : String(err)),
      );
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, []);

  const act = (work: Promise<{ builds: BuildRecord[] }>): void => {
    void work
      .then((r) => setBuilds(r.builds))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : String(err)),
      );
  };

  const active = builds?.filter(
    (b) => b.status === "running" || b.status === "waiting",
  );
  const again = (b: BuildRecord): void => {
    setDraft({ dir: b.dir, task: b.task });
    setStarting(true);
  };
  // A phone's builds are tiles: what the card's four buttons do is a long press away, by the same calls.
  const phone = useSheetMode();
  const held = useHeldMenu((id) => {
    const b = builds?.find((each) => String(each.id) === id);
    if (!b) return undefined;
    const live = b.status === "running" || b.status === "waiting";
    return {
      label: b.dir,
      items: heldItems([{ label: "Open log", act: () => setReading(b.id) }, live ? { label: "Interrupt", act: () => act(api.interruptBuild(b.id)) } : { label: "Again", act: () => again(b) }], {
        danger: [live ? { label: "Stop", act: () => act(api.stopBuild(b.id)) } : { label: "Forget", act: () => act(api.forgetBuild(b.id)) }],
      }),
    };
  });

  return (
    <div className="builds">
      <PageBar
        title="Runs"
        primary={
          /* Starting one was only possible by asking KOS to, which is a long
             way round when you already know the folder and the job. */
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setStarting(true)}
          >
            New build
          </button>
        }
      />
      <RunsTabs current="builds" />

      {/* A drawer, like the build log it will become and like everything
          else with more than a field or two in it. */}
      <Drawer
        open={starting}
        title="Start a build"
        subtitle="It works inside one folder, and asks before anything outside it"
        onClose={() => setStarting(false)}
      >
        <form
          className="agent-start"
          onSubmit={(e) => {
            e.preventDefault();
            const dir = draft.dir.trim();
            const task = draft.task.trim();
            if (!dir || !task) return;
            setBusy(true);
            void api
              .startBuild(dir, task)
              .then(() => {
                setStarting(false);
                setDraft({ dir: "", task: "" });
                load();
              })
              .catch((err: unknown) =>
                setError(err instanceof Error ? err.message : String(err)),
              )
              .finally(() => setBusy(false));
          }}
        >
          <label className="kos-field">
            <span className="kos-field-label">Folder</span>
            {/* A list of what is already there, and still typeable: the
                folder may not exist yet. A free-text box gave no idea what
                the paths in this workspace even look like. */}
            <input
              className="kos-input"
              autoFocus={!isCoarse()}
              list="agent-folders"
              placeholder="sites/expenses"
              value={draft.dir}
              onChange={(e) => setDraft({ ...draft, dir: e.target.value })}
            />
            <datalist id="agent-folders">
              {folders.map((f) => (
                <option key={f} value={f} />
              ))}
            </datalist>
            {folders.length > 0 && (
              <div className="agent-folder-picks">
                <Chips options={folders.slice(0, 8).map((f) => [f, f] as const)} selected={draft.dir} onChoose={(dir) => setDraft({ ...draft, dir })} />
              </div>
            )}
            <span className="hint">
              Workspace-relative, created if missing. The build works only in
              here; anything outside it comes back to you for approval.
            </span>
          </label>
          <label className="kos-field">
            <span className="kos-field-label">Task</span>
            <textarea
              className="ops-textarea"
              rows={5}
              placeholder="What to build, in full."
              value={draft.task}
              onChange={(e) => setDraft({ ...draft, task: e.target.value })}
            />
            <span className="hint">
              It cannot see this page or any chat, so say everything it needs
              to know.
            </span>
          </label>
          <SheetFoot
            inline
            onCancel={() => setStarting(false)}
            primary={
              <button type="submit" className="btn btn--primary" disabled={busy || !draft.dir.trim() || !draft.task.trim()}>
                {busy ? "Starting…" : "Start"}
              </button>
            }
          />
        </form>
      </Drawer>

      {error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      )}

      {/* Where the builds will be while they are read, never a blank page. */}
      {builds === null && !error && <EmptyState loading />}
      {builds && builds.length === 0 && (
        <EmptyState title="Nothing running">
          KOS starts one when a piece of work is bigger than editing a file, and it
          appears here while it works. A build works in a folder of its own; any
          command outside that folder asks you first.
        </EmptyState>
      )}

      {active && active.length === 0 && builds && builds.length > 0 && (
        <EmptyState variant="inline">Nothing running now. Recent builds below.</EmptyState>
      )}

      {phone ? (
        <ul className="builds-list tiles" {...held.area}>
          {builds?.map((b) => (
            <Build key={b.id} build={b} held={held} onStop={(id) => act(api.stopBuild(id))} onInterrupt={(id) => act(api.interruptBuild(id))} onOpen={setReading} onAgain={again} onForget={(id) => act(api.forgetBuild(id))} />
          ))}
        </ul>
      ) : (
        <div className="builds-list">
          <AnimatePresence initial={false}>
            {builds?.map((b) => (
              <m.div key={b.id} layout variants={listItem} initial="hidden" animate="show" exit="exit">
                <Build build={b} onStop={(id) => act(api.stopBuild(id))} onInterrupt={(id) => act(api.interruptBuild(id))} onOpen={setReading} onAgain={again} onForget={(id) => act(api.forgetBuild(id))} />
              </m.div>
            ))}
          </AnimatePresence>
        </div>
      )}
      {held.menu}

      {/* Presence so the drawer can animate out; returning null on close
          skips the exit entirely and it vanishes instead. */}
      <AnimatePresence>
        {reading !== null && (
          <AgentTerminal
            key={reading}
            id={reading}
            onClose={() => setReading(null)}
            onDecide={onDecide}
            deciding={deciding}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
