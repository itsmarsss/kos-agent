import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from "react";
import { ChatIcon, ClockIcon, Face, faceLookOf, GroupHead, heldItems, type HeldMenuOf, IconLink, KOS_SEED, Markdown, moodOf, NavIcon, PageBar, Row, RowGroup, type RowProps, SendIcon, StatusChip, toast, useCrumbsFolded, useHeldMenu, useKosLook, useListKeys, When, useSheetMode } from "@kos/kit";
import { bytesWords, kindWord, momentWords, STATE_WORDS } from "@kos/shared";

import { titleOf } from "./AgentEditor.js";
import { api, type Conversation, type CronJob, type Project, type ProjectDetail } from "./api.js";
import { useOwnedArtifacts } from "./ArtifactRail.js";
import { artifactMenu, useArtifactOps } from "./ArtifactManage.js";
import { ArtifactCard } from "./ArtifactsPage.js";
import { FileIcon } from "./FileIcon.js";
import { copyPaths } from "./finder/ops.js";
import { withParams } from "./hashparams.js";
import { KIND_WORD } from "./artifactowner.js";
import { ConfirmButton } from "./kit.js";
import { ProjectEdit } from "./ProjectEdit.js";
import { ProjectMark } from "./ProjectMark.js";
import { useProjectOps } from "./projectops.js";
import { deleteWords } from "./ProjectPane.js";
import { attentionOf, blobsFor, chatsOf, jobChip, rowsWords, statusChip, tableWords, threadChip, useFailingJobs } from "./projectstate.js";
import { hrefFor } from "./routes.js";
import { scheduleWords } from "./schedule.js";
import { jobTitle } from "./schedulewords.js";
import { useDashboardTheme } from "./theme.js";

/**
 * A project's own page: what its orchestrator last said and a box to ask it
 * for more, then what the project holds, each a group of the kit's rows
 * under its count: its chats, its schedules, the blobs working for it, its
 * artifacts (cards, having pictures), its tables and its files. The panel
 * beside one of its chats says the same things in the same rows.
 */

export interface ProjectOverviewProps {
  project: Project;
  projects: Project[];
  conversations: Conversation[];
  /** The chats have not been read yet: no orchestrator is known to be missing. */
  loading?: boolean;
  crons: CronJob[];
  /** A chat of the project's, its orchestrator's or a blob's work for it, wherever that opens. */
  onOpenChat: (id: string) => void;
  onOpenFile: (path: string) => void;
  onOpenArtifact: (id: string) => void;
  /** The editor on a job, or on a new one for this project. */
  onEditCron: (job?: CronJob) => void;
  onRunCron: (job: CronJob) => void;
  /** The schedule being run by hand, until the host has taken it. */
  firing?: number | null;
  onDelete: (slug: string) => Promise<void>;
  onBack: () => void;
  onChanged: () => void | Promise<void>;
  onError: (message: string) => void;
}

/** How often the page reads the project again, so what an agent made shows up. */
const POLL_MS = 5000;
/** How many rows a group shows before All. */
const SHOWN = 6;
/** How many artifacts are drawn as cards: one row of them at the widest; the sheet shows as many as its row holds. */
const CARDS = 4;

const words = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** What was asked of a project and did not reach it, kept for its box. */
const unsent = new Map<string, string>();

/** What a project's page last read of it, so coming back does not pass through an empty page. */
const remembered = new Map<string, ProjectDetail>();

/** What a project's orchestrator last said. */
interface LastWords {
  text: string;
  at?: number;
}

/** The last words each project's page showed: over all the rest, so on Back they are there at once, and the page it is scrolled down is as tall as it was left. */
const lastWords = new Map<string, LastWords | null>();

export function ProjectOverview({ project, projects, conversations, loading = false, crons, onOpenChat, onOpenFile, onOpenArtifact, onEditCron, onRunCron, firing = null, onDelete, onBack, onChanged, onError }: ProjectOverviewProps): ReactElement {
  const { slug, name } = project;
  const own = project.type !== "system";
  const orchestratorId = `project:${slug}`;
  const orchestrator = conversations.find((c) => c.id === orchestratorId);
  const [detail, setDetail] = useState<ProjectDetail | undefined>(remembered.get(slug));
  const [last, setLast] = useState<LastWords | null>(lastWords.get(slug) ?? null);
  const [ask, setAsk] = useState(() => unsent.get(slug) ?? "");
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => void (shown.current = false);
  }, []);
  const [starting, setStarting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [allChats, setAllChats] = useState(false);
  const [allJobs, setAllJobs] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const failing = useFailingJobs();
  const ops = useProjectOps(onChanged);
  const kos = useKosLook();
  const theme = useDashboardTheme();
  const folded = useCrumbsFolded();
  // A phone keeps the name whole in its bar: New chat is in the bar's menu there.
  const phone = useSheetMode();
  const [managed, setManaged] = useState(0);
  const artifacts = useOwnedArtifacts(useMemo(() => ({ project: slug }), [slug]), managed);
  const artifactOps = useArtifactOps({
    projects,
    onChanged: (change) => {
      setManaged((n) => n + 1);
      if (change.op === "trash") toast.success(`Moved “${change.record.title}” to the trash`, { action: { label: "Undo", run: () => artifactOps.restore(change.record) } });
    },
    onError,
  });

  useEffect(() => {
    let stale = false;
    const load = (): void =>
      void api
        .projectDetail(slug)
        .then((d) => {
          if (stale) return;
          remembered.set(slug, d);
          setDetail(d);
        })
        .catch((err: unknown) => !stale && !remembered.has(slug) && onError(words(err)));
    load();
    // Nothing is fetched for a tab nobody is looking at.
    const t = setInterval(() => document.visibilityState !== "hidden" && load(), POLL_MS);
    return () => {
      stale = true;
      clearInterval(t);
    };
  }, [slug]);

  // A project built inline has no orchestrator thread until something opens it: opening its page stands it up.
  const standing = Boolean(orchestrator);
  useEffect(() => {
    if (standing || loading) return;
    void api
      .projectChat(slug)
      .then(() => onChanged())
      .catch((err: unknown) => onError(words(err)));
  }, [slug, standing, loading]);

  // The orchestrator's last word, read again whenever its thread moves.
  const moved = orchestrator?.updatedAt;
  useEffect(() => {
    if (!standing) return;
    let stale = false;
    void api
      .conversation(orchestratorId, 20)
      .then((r) => {
        if (stale) return;
        const said = [...r.events].reverse().find((e) => e.kind === "message" && e.role === "kos" && e.text.trim() !== "");
        const spoken = said && said.kind === "message" ? { text: said.text, ...(said.at === undefined ? {} : { at: said.at }) } : null;
        lastWords.set(slug, spoken);
        setLast(spoken);
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [orchestratorId, standing, moved]);

  const chats = useMemo(() => chatsOf(conversations, slug), [conversations, slug]);
  const blobs = useMemo(() => blobsFor(conversations, slug), [conversations, slug]);
  const everyJob = useMemo(() => crons.filter((c) => c.projectSlug === slug), [crons, slug]);
  const jobs = useMemo(() => (allJobs ? everyJob : everyJob.slice(0, SHOWN)), [everyJob, allJobs]);
  const files = useMemo(() => [...(detail?.files ?? [])].sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, SHOWN), [detail]);
  const shownChats = useMemo(() => (allChats ? chats : chats.slice(0, SHOWN - 1)), [chats, allChats]);
  const tables = detail?.tables ?? [];
  const sites = detail?.sites ?? [];
  const folder = detail?.folder ?? `projects/${slug}`;

  /** Every row that opens, in the page's order: where the list's keys walk. */
  const ids = useMemo(
    () => [...(standing ? [`chat:${orchestratorId}`] : []), ...shownChats.map((c) => `chat:${c.id}`), ...jobs.map((c) => `job:${c.id}`), ...blobs.map((c) => `chat:${c.id}`), ...files.map((f) => `file:${f.path}`)],
    [standing, orchestratorId, shownChats, jobs, blobs, files],
  );
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);
  const open = useCallback(
    (id: string): void => {
      const at = id.indexOf(":");
      const kind = id.slice(0, at);
      const rest = id.slice(at + 1);
      if (kind === "chat") onOpenChat(rest);
      else if (kind === "file") onOpenFile(rest);
      else if (kind === "job") {
        const job = jobs.find((c) => String(c.id) === rest);
        if (job) onEditCron(job);
      }
    },
    [onOpenChat, onOpenFile, onEditCron, jobs],
  );
  useListKeys({ ids, current, setCurrent, list, onOpen: open, enabled: !editing });
  const setArchived = async (c: Conversation, archived: boolean): Promise<void> => {
    try {
      await api.archiveConversation(c.id, archived);
      await onChanged();
      toast.success(`${archived ? "Archived" : "Unarchived"} “${c.title}”`, archived ? { action: { label: "Undo", run: () => void setArchived(c, false) } } : {});
    } catch (err) {
      onError(words(err));
    }
  };
  /** A finger's long press on a row, by its list id: what can be done with it from here. The orchestrator's and a blob's threads are only opened, so they have none. */
  const menuOf = (id: string): HeldMenuOf | undefined => {
    const at = id.indexOf(":");
    const rest = id.slice(at + 1);
    const opened = { label: "Open", act: () => open(id) };
    switch (id.slice(0, at)) {
      case "chat": {
        const c = chats.find((each) => each.id === rest);
        return c && { label: c.title, mark: <ChatIcon size={18} />, items: heldItems([opened, { label: "Archive", act: () => void setArchived(c, true) }]) };
      }
      case "job": {
        const job = everyJob.find((each) => String(each.id) === rest);
        const chat = job?.conversationId;
        return job && { label: jobTitle(job.name), mark: <ClockIcon size={18} />, items: heldItems([opened, { label: "Run now", act: () => onRunCron(job), disabled: firing === job.id || job.running === true }, Boolean(chat) && { label: "Open chat", act: () => onOpenChat(chat!) }]) };
      }
      case "file": {
        const f = files.find((each) => each.path === rest);
        return f && { label: f.name, mark: <FileIcon name={f.name} kind={f.kind} size={20} />, items: heldItems([opened, { label: "Copy path", act: () => copyPaths([f.path]) }]) };
      }
      case "artifact": {
        const a = artifacts.find((each) => each.id === rest);
        return a && artifactMenu(a, artifactOps, () => onOpenArtifact(a.id));
      }
      default:
        return undefined;
    }
  };
  const held = useHeldMenu(menuOf);
  const keyed = (id: string): Pick<RowProps, "onHold" | "held"> & { id: string; current: boolean; onFocus: (id: string) => void; onOpen: (id: string) => void } => ({ id, current: keyAt === id, onFocus: setCurrent, onOpen: open, ...(phone ? held.row(id) : {}) });

  /** A chat for one piece of the project's work, opened empty, to be named by what is said in it. */
  const startChat = (): void => {
    if (starting) return;
    setStarting(true);
    void api
      .createProjectAgent(slug)
      .then(async (made) => {
        await onChanged();
        onOpenChat(made.id);
      })
      .catch((err: unknown) => onError(words(err)))
      .finally(() => setStarting(false));
  };
  /** What was typed goes to the orchestrator, and its chat opens on the turn. */
  const send = (e: FormEvent): void => {
    e.preventDefault();
    const text = ask.trim();
    if (!text || !standing) return;
    unsent.delete(slug);
    // Not sent: the words are back in the box, here or when this page is next opened.
    void api.message(text, orchestratorId).catch((err: unknown) => {
      unsent.set(slug, text);
      if (shown.current) setAsk((now) => now || text);
      onError(words(err));
    });
    setAsk("");
    void onChanged();
    onOpenChat(orchestratorId);
  };

  const attention = attentionOf(slug, conversations, crons, failing);
  // A phone's bar says it in the state's one word; which schedule and why is in its row below.
  const chip = attention ? (phone ? { tone: attention.tone } : attention) : statusChip(project.status);
  const headline = artifacts.find((a) => a.headline)?.headline;
  const archived = project.status === "archived";
  const facts = [
    { label: "Kind", value: kindWord(project.type) },
    { label: "Status", value: STATE_WORDS[project.status as keyof typeof STATE_WORDS]?.word ?? project.status },
    ...(headline ? [{ label: headline.label, value: String(headline.value) }] : []),
    {
      label: "Colour",
      value: <ProjectMark slug={slug} name={name} colour={project.colour} />,
    },
    ...(project.createdAt ? [{ label: "Created", value: momentWords(project.createdAt) }] : []),
  ];

  return (
    <div className="project-ov" ref={list}>
      <PageBar
        title={name}
        mark={<ProjectMark slug={slug} name={name} colour={project.colour} />}
        {...(own ? { crumbs: [{ label: "Projects", href: hrefFor({ name: "projects" }) }] } : {})}
        {...(folded ? { back: { label: own ? "Back to Projects" : "Back to Chats", onBack } } : {})}
        {...(chip ? { status: chip } : {})}
        details={{ ...(project.description ? { about: project.description } : {}), facts }}
        {...(own ? { onRename: (title: string) => ops.save(slug, { name: title }).catch((err: unknown) => onError(words(err))) } : {})}
        actions={
          <span className="page-bar-wide">
            <IconLink label="Open in Files" href={hrefFor({ name: "files", path: folder })}>
              <NavIcon name="files" />
            </IconLink>
          </span>
        }
        menu={[
          ...(phone ? [{ label: "New chat", act: startChat }] : []),
          ...(own ? [{ label: "Edit", act: () => setEditing(true) }] : []),
          { label: "Open in Files", act: () => onOpenFile(folder), narrow: true },
          { label: "New schedule", act: () => onEditCron() },
          ...(own ? [{ label: archived ? "Unarchive" : "Archive", act: () => void ops.setStatus(project, archived ? "active" : "archived"), divided: true }] : []),
        ]}
        {...(own ? { menuRows: <ConfirmButton role="menuitem" className="kos-menu-row is-danger" label="Delete project" confirmLabel="Delete for good" text={deleteWords(name)} onConfirm={() => void onDelete(slug).catch(() => undefined)} /> } : {})}
        {...(phone
          ? {}
          : {
              primary: (
                <button type="button" className="btn btn--primary" disabled={starting} onClick={startChat}>
                  New chat
                </button>
              ),
            })}
      />

      <div className="project-ov-body">
        <section className="project-ov-top" aria-label="Orchestrator">
          {last && (
            <div className="project-ov-last">
              <Face seed={KOS_SEED} look={faceLookOf(kos)} size={28} mood={moodOf(orchestrator?.activity)} label="" />
              <div className="project-ov-said">
                {/* A link in a line of words: its words' size, as a link in prose is. */}
                <p className="project-ov-who">
                  <a href={hrefFor({ name: "project", slug, id: orchestratorId })}>Orchestrator</a>
                  {last.at !== undefined && <> · <When at={last.at} /></>}
                </p>
                <div className={`project-ov-words${last.text.length > 240 || last.text.split("\n").length > 3 ? " is-cut" : ""}`}>
                  <Markdown text={last.text} />
                </div>
              </div>
            </div>
          )}
          <form className="project-ov-ask" onSubmit={send}>
            <input className="kos-input" value={ask} aria-label={`Ask ${name}`} placeholder={`Ask ${name}`} enterKeyHint="send" onChange={(e) => setAsk(e.target.value)} />
            <button type="submit" className="send" aria-label="Send" disabled={!ask.trim() || !standing}>
              <SendIcon size={15} />
            </button>
          </form>
        </section>

        <div className="project-ov-grid">
          <RowGroup
            title="Chats"
            empty={!orchestrator && chats.length === 0 && "None yet"}
            count={chats.length + (orchestrator ? 1 : 0)}
            action={
              chats.length > shownChats.length ? (
                <button type="button" className="link" onClick={() => setAllChats(true)}>
                  All
                </button>
              ) : undefined
            }
          >
            {orchestrator && (
              <Row {...keyed(`chat:${orchestratorId}`)} size="one" lead={<ChatIcon size={15} />} tone="violet" title="Orchestrator" status={chipOf(orchestrator)} time={<When at={orchestrator.updatedAt} />} />
            )}
            {shownChats.map((c) => (
              <Row key={c.id} {...keyed(`chat:${c.id}`)} size="one" lead={<ChatIcon size={15} />} tone="accent" title={c.title} status={chipOf(c)} time={<When at={c.updatedAt} />} />
            ))}
          </RowGroup>

          <div className="project-ov-col">
            <RowGroup
              title="Schedules"
              empty={everyJob.length === 0 && "None yet"}
              count={everyJob.length}
              action={
                <span className="project-ov-acts">
                  {everyJob.length > jobs.length && (
                    <button type="button" className="link" onClick={() => setAllJobs(true)}>
                      All
                    </button>
                  )}
                  <button type="button" className="link" onClick={() => onEditCron()}>
                    New
                  </button>
                </span>
              }
            >
              {jobs.map((c) => {
                const broken = failing.get(c.id);
                const state = jobChip(c, failing);
                return (
                  <Row
                    key={c.id}
                    {...keyed(`job:${c.id}`)}
                    lead={<ClockIcon size={15} />}
                    tone={broken ? "danger" : "violet"}
                    title={jobTitle(c.name)}
                    meta={[broken ?? scheduleWords(c.schedule)]}
                    status={state && <StatusChip tone={state.tone} word={state.word} quiet />}
                    time={c.enabled && c.nextRunAt ? <When at={c.nextRunAt} /> : undefined}
                  />
                );
              })}
            </RowGroup>
            {blobs.length > 0 && (
              <RowGroup title="Blobs" count={blobs.length}>
                {blobs.map((c) => (
                  <Row key={c.id} {...keyed(`chat:${c.id}`)} size="one" bareLead lead={<Face seed={c.blob!} look={c.face ?? {}} size={28} mood={moodOf(c.activity)} label="" />} title={titleOf(c.blob!)} status={chipOf(c)} time={<When at={c.updatedAt} />} />
                ))}
              </RowGroup>
            )}
          </div>
        </div>

        {artifacts.length > 0 && (
          <section className="list-rows-section" aria-label="Artifacts">
            <GroupHead
              title="Artifacts"
              count={artifacts.length}
              action={
                <a className="link" href={withParams(hrefFor({ name: "artifacts" }), { owner: slug })}>
                  All
                </a>
              }
            />
            {phone ? (
              // On a phone's page of one project, an artifact is a row as its chats and files are: the kind's mark, its title, when.
              <ul className="list-rows">
                {artifacts.slice(0, CARDS).map((a) => (
                  <Row key={a.id} id={`artifact:${a.id}`} lead={<NavIcon name={a.artifactKind} />} tone="muted" title={a.title} meta={[a.kind === "html" ? KIND_WORD[a.artifactKind] : "Widget page"]} time={<When at={a.updatedAt} />} onOpen={() => onOpenArtifact(a.id)} {...held.row(`artifact:${a.id}`)} />
                ))}
              </ul>
            ) : (
              <ul className="artifact-grid project-ov-cards">
                {artifacts.slice(0, CARDS).map((a) => (
                  <li key={a.id}>
                    <ArtifactCard a={a} theme={theme} onOpen={() => onOpenArtifact(a.id)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <div className="project-ov-grid">
          {tables.length > 0 && (
            <RowGroup title="Tables" count={tables.length}>
              {tables.map((t) => (
                <Row key={t.name} id={`table:${t.name}`} lead={<NavIcon name="sheet" />} tone="muted" title={<span title={t.name}>{tableWords(t.name, slug)}</span>} meta={[rowsWords(t.rows), `${t.columns} columns`]} />
              ))}
            </RowGroup>
          )}
          <RowGroup
            title="Files"
            empty={detail !== undefined && files.length === 0 && "Empty"}
            count={detail?.files.length ?? 0}
            action={
              <a className="link" href={hrefFor({ name: "files", path: folder })}>
                Open in Files
              </a>
            }
          >
            {files.map((f) => (
              <Row key={f.path} {...keyed(`file:${f.path}`)} size="one" lead={<FileIcon name={f.name} kind={f.kind} size={16} />} tone="muted" title={f.name} status={f.kind === "file" ? <span className="project-ov-size">{bytesWords(f.size)}</span> : undefined} time={<When at={f.modifiedAt} />} />
            ))}
          </RowGroup>
          {sites.length > 0 && (
            <RowGroup title="Sites" count={sites.length}>
              {sites.map((site) => (
                <Row
                  key={site.path}
                  id={`site:${site.path}`}
                  size="one"
                  lead={<NavIcon name="browser" />}
                  tone="muted"
                  title={
                    detail?.sitesBase && site.hasIndex ? (
                      <a className="link" href={`${detail.sitesBase}/${encodeURIComponent(site.project)}/${encodeURIComponent(site.name)}/`} target="_blank" rel="noreferrer noopener">
                        {site.name}
                      </a>
                    ) : (
                      site.name
                    )
                  }
                  status={!site.hasIndex && <StatusChip tone="off" word="Not live" quiet />}
                  time={<When at={site.modifiedAt} />}
                />
              ))}
            </RowGroup>
          )}
        </div>
      </div>

      {held.menu}
      {artifactOps.dialogs}
      <ProjectEdit project={editing ? project : null} taken={projects.map((p) => p.name)} onSave={ops.save} onClose={() => setEditing(false)} />
    </div>
  );
}

/** A thread's state at its row's trail, or nothing while it is quiet. */
function chipOf(c: Conversation): ReactElement | undefined {
  const chip = threadChip(c);
  return chip ? <StatusChip tone={chip.tone} word={chip.word} quiet /> : undefined;
}
