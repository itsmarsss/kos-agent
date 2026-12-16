import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Card, ChatFlags, Face, Facts, lookOf, moodOf, NotFound, PaneHead, Row, RowGroup, StatusChip, StatusPill, Tag, toast, When, type StatusTone } from "@kos/kit";
import { momentWords } from "@kos/shared";

import { AgentEditor, titleOf } from "./AgentEditor.js";
import { api, type AgentInfo, type Conversation, type CronJob } from "./api.js";
import { blobChip, blobStateOf, lastRunOf, nowLine, type LastRun } from "./blobstate.js";
import { scheduleWords } from "./schedule.js";
import { Drawer } from "./Drawer.js";
import { ConfirmButton } from "./kit.js";
import { panelFrame } from "./paneldrawer.js";
import { ProjectExplorer } from "./ProjectExplorer.js";
import { hrefFor } from "./routes.js";
import { groupsOf } from "./ToolPicker.js";
import { lastRunWords } from "./schedulewords.js";

/**
 * The column beside a blob's thread: who it is, how it is doing,
 * when it runs, its chats, what it may reach, and what is in its folder. The
 * thread is where the agent is talked to; this is where it is kept. The
 * column takes the agent's own colour, so each one's page is its own.
 */

/** What the page's bar says and does for the blob, from its panel: its state, Run now, Edit, Delete. */
export interface BlobControls {
  title: string;
  chip: { tone: StatusTone; word: string } | null;
  /** Run its schedule now; absent without a schedule. */
  run?: () => void;
  running: boolean;
  edit: () => void;
  remove: () => void;
}

/** Its chats: its own, then each one a project asked it for. */
export interface BlobChats {
  own?: Conversation;
  asked: readonly { chat: Conversation; project: string }[];
  activeId?: string;
  onOpen: (id: string) => void;
}

export interface AgentPanelProps {
  name: string;
  onOpenFile: (path: string) => void;
  onChanged: () => void;
  /** Ask KOS about files in the folder, in this chat. */
  onAskAboutFiles?: (paths: string[]) => void;
  onError: (message: string) => void;
  onNotice: (text: string) => void;
  /** The agent was removed; the page it sat on has nothing left to show. */
  onRemoved: () => void;
  hidden?: boolean;
  /** Drawn as a drawer over the chat, where the page has no room for its column: a modal while it is. */
  modal?: boolean;
  /** Shuts the drawer: its ×, as a phone has no room beside it for the toggle that opened it. */
  onClose?: () => void;
  /** The artifacts of the projects it works in, listed under its folder. */
  rail?: ReactNode;
  /** The schedules, for its last run. */
  crons?: readonly CronJob[];
  chats?: BlobChats;
  /** Its state and verbs as they change, for the page's bar. */
  onControls?: (controls: BlobControls | null) => void;
}

const POLL_MS = 5000;

/** The Last run fact: when, and that it failed when it did. */
function lastRunFact(last: LastRun | null): ReactNode {
  if (!last || last.at === null) return last?.failed ? "Failed" : lastRunWords(null);
  return last.failed ? (
    <>
      <When at={last.at} /> · failed
    </>
  ) : (
    <When at={last.at} />
  );
}

/** What each blob's panel last showed, so opening it again does not pass through "Loading…". */
const remembered = new Map<string, AgentInfo | null>();

export function AgentPanel({ name, onOpenFile, onAskAboutFiles, onChanged, onError, onNotice, onRemoved, hidden = false, modal = false, onClose, rail, crons = [], chats, onControls }: AgentPanelProps): ReactElement {
  const [agent, setAgent] = useState<AgentInfo | null | undefined>(remembered.get(name));
  const [invalidReason, setInvalidReason] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    try {
      const r = await api.agents();
      const found = r.agents.find((a) => a.name === name) ?? null;
      remembered.set(name, found);
      setAgent(found);
      setInvalidReason(r.invalid.find((i) => i.name === name)?.reason ?? null);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  }, [name, onError]);

  // Another blob is another panel: what it last showed, or nothing until read.
  useEffect(() => {
    setAgent(remembered.get(name));
  }, [name]);

  useEffect(() => {
    if (hidden) return;
    void load();
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") void load();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [load, hidden]);

  const run = async (work: () => Promise<void>, done?: string): Promise<void> => {
    setBusy(true);
    try {
      await work();
      await load();
      onChanged();
      if (done) onNotice(done);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const job = agent?.job ? crons.find((c) => c.id === agent.job!.id) : undefined;
  const last = agent ? lastRunOf(agent, job) : null;
  const state = agent ? blobStateOf(agent, last, job) : "idle";
  const chip = running ? blobChip("working") : blobChip(state);
  const title = titleOf(name);

  /** Its schedule's prompt now: a toast that says how the run went once it has. */
  const runNow = (): void => {
    setRunning(true);
    const work = api.runAgent(name).then((r) => {
      if (!r.ok) throw new Error(r.error ?? "the run did not finish");
      return r;
    });
    window.setTimeout(() => void load(), 600);
    void toast
      .promise(work, { pending: `Running ${title}`, success: `${title} ran`, error: `${title} failed` })
      .catch(() => undefined)
      .finally(() => {
        setRunning(false);
        void load();
        onChanged();
      });
  };
  const remove = (): void => {
    void run(async () => {
      await api.deleteAgent(name);
    }, `Removed ${name}; its thread stays as a chat`).then(onRemoved);
  };

  // The bar's verbs call the latest of these, so telling the page again is only for what it draws.
  const verbs = useRef({ runNow, remove, edit: () => setEditing(true) });
  verbs.current = { runNow, remove, edit: () => setEditing(true) };
  const scheduled = Boolean(agent?.job);
  const present = agent !== null && agent !== undefined;
  useEffect(() => {
    if (!onControls) return;
    if (!present) {
      onControls(null);
      return;
    }
    onControls({
      title,
      chip,
      ...(scheduled ? { run: () => verbs.current.runNow() } : {}),
      running,
      edit: () => verbs.current.edit(),
      remove: () => verbs.current.remove(),
    });
    // The chip's words, not its object: a poll that changes nothing tells the page nothing.
  }, [onControls, present, title, chip?.tone, chip?.word, scheduled, running]);
  useEffect(() => () => onControls?.(null), [onControls]);

  if (agent === undefined) {
    return (
      <aside className="project-panel agent-panel" {...panelFrame(hidden, modal)}>
        <p className="ops-muted">Loading…</p>
      </aside>
    );
  }
  if (agent === null) {
    return (
      <aside className="project-panel agent-panel" {...panelFrame(hidden, modal)}>
        {invalidReason ? (
          <>
            <p className="ops-alert ops-alert--err" role="alert">
              {`This blob's file can't be read: ${invalidReason}.`}
            </p>
            <button type="button" className="btn btn--sm" onClick={() => onOpenFile(`blobs/${name}/blob.md`)}>
              Open the file
            </button>
          </>
        ) : (
          <NotFound what="blob" name={name} back={{ label: "Back to Blobs", href: hrefFor({ name: "blobs" }) }} />
        )}
      </aside>
    );
  }

  const paused = Boolean(agent.job && !agent.job.enabled);
  const hue = lookOf(agent.name, agent.face ?? {}).hue;

  return (
    <aside className="project-panel agent-panel" {...panelFrame(hidden, modal)} aria-label={`${title}, the blob`} style={{ "--blob-h": String(hue) } as CSSProperties}>
      {/* Who it is, as a project's pane says it: its face, its name, how it is doing, what it is for. One state, the list's. */}
      <PaneHead
        {...(modal && onClose ? { onClose } : {})}
        mark={<Face seed={agent.name} look={agent.face ?? {}} size={36} mood={moodOf(agent.thread?.activity, { paused })} />}
        title={title}
        sub={nowLine(agent, running ? "working" : state, last)}
        pill={chip ? <StatusChip tone={chip.tone} word={chip.word} quiet /> : agent.job && <StatusPill state="on" />}
        desc={agent.description}
      >
        <div className="project-head-acts">
          <button type="button" className="btn btn--sm" title="Its folder on the Files page" onClick={() => onOpenFile(agent.folder)}>
            Open in Files
          </button>
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => setEditing(true)}>
            Edit
          </button>
        </div>
      </PaneHead>

      {/* Its sections as a project's panel draws them: under a hairline each. */}
      <Card className="project-panel-section" title="Schedule">
        {agent.job ? (
          <>
            <Facts
              facts={[
                { label: "Runs", value: paused ? `${scheduleWords(agent.job.schedule)}, paused` : scheduleWords(agent.job.schedule) },
                { label: "Next", value: agent.job.nextRunAt ? momentWords(agent.job.nextRunAt) : paused ? "When it is resumed" : "On its schedule" },
                { label: "Last run", value: lastRunFact(last) },
              ]}
            />
            <div className="agent-acts">
              <button type="button" className="btn btn--sm" disabled={busy || running} title="Run its scheduled prompt now, in its thread" onClick={runNow}>
                {running ? "Running…" : "Run now"}
              </button>
              <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void run(() => api.setCronEnabled(agent.job!.id, paused).then(() => undefined), paused ? "Resumed" : "Paused")}>
                {paused ? "Resume" : "Pause"}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="agent-when">On request</p>
            <p className="hint">It works when you speak to it or KOS dispatches it. Edit to give it a schedule.</p>
          </>
        )}
        {/* Its history is its memory, so its taint stays with it until you trust it again. */}
        <ChatFlags key={agent.conversationId} tainted={agent.thread?.tainted} onTrust={() => run(() => api.trustChat(agent.conversationId).then(() => undefined), `${title} is trusted again`)} />
      </Card>

      {chats && (
        <Card className="project-panel-section" title="Chats">
          <RowGroup bare label="Its chats">
            {chats.own && (
              <Row id={chats.own.id} size="one" title="Its own chat" open={chats.activeId === chats.own.id} time={<When at={chats.own.updatedAt} />} onOpen={chats.onOpen} />
            )}
            {chats.asked.map(({ chat, project }) => (
              <Row key={chat.id} id={chat.id} title={project} meta={["Asked by the project"]} open={chats.activeId === chat.id} time={<When at={chat.updatedAt} />} onOpen={chats.onOpen} />
            ))}
          </RowGroup>
          {chats.asked.length === 0 && <p className="hint">No project has asked it for help yet. A project's orchestrator can ask it, and its work shows here.</p>}
        </Card>
      )}

      {/* Its folder, browsed in place as a project's is: blob.md says what
          it is, and the rest is what it has made. */}
      <ProjectExplorer label={agent.name} root={agent.folder} upload={(file, dir) => api.uploadFile(dir ? `${agent.folder}/${dir}` : agent.folder, file)} onOpenInFiles={onOpenFile} {...(onAskAboutFiles ? { onAsk: onAskAboutFiles } : {})} onChanged={onChanged} paused={hidden} />

      {rail}

      <Card className="project-panel-section" title="Reach">
        <div className="tags">
          {agent.tools?.length ? (
            groupsOf(agent.tools).map((g) => (
              <Tag key={g.name} title={`${g.line} (${g.families.join(", ")})`}>
                {g.name}
              </Tag>
            ))
          ) : (
            <Tag title="Every tool KOS has">Everything KOS can do</Tag>
          )}
          <Tag title={agent.memory === "own" ? "What it remembers is its own" : "It shares memory with the project it is in, or the global pool"}>{agent.memory === "own" ? "Own memory" : "Shared memory"}</Tag>
          <Tag title={agent.task === "cheap" ? "The cheap model, for routine checks" : "The model for thinking, for work that needs judgement"}>{agent.task === "cheap" ? "Cheap model" : "Thinking model"}</Tag>
          {agent.report === "always" && <Tag title="Each scheduled run's answer is sent to you, tagged as its own">Reports each run</Tag>}
        </div>
      </Card>

      {/* Delete is also in the bar's ⋯, so it is never only past the fold. */}
      <footer className="agent-foot">
        <span className="hint">Delete takes it away for good; its thread stays as a chat.</span>
        <ConfirmButton label="Delete" confirmLabel="Delete for good" text={`Delete ${title}? Its thread stays as a chat.`} disabled={busy} onConfirm={remove} />
      </footer>

      <Drawer open={editing} title={`Edit ${title}`} subtitle="What you save, it follows from its next run" wide onClose={() => setEditing(false)}>
        {editing && (
          <AgentEditor
            initial={agent}
            onSaved={(saved) => {
              setEditing(false);
              setAgent(saved);
              onChanged();
              onNotice(`Saved ${titleOf(saved.name)}.`);
            }}
            onCancel={() => setEditing(false)}
          />
        )}
      </Drawer>
    </aside>
  );
}
