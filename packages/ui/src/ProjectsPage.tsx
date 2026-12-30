import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { EmptyState, GroupHead, HoldMore, ListLayout, NewButton, PageBar, StatusChip, Tile, useHeldMenu, useListKeys, usePaneMode, When, useSheetMode } from "@kos/kit";
import { kindWord } from "@kos/shared";

import { api, type Conversation, type CronJob, type PageSummary, type Project, type ProjectDetail } from "./api.js";
import { useBackCloses } from "./backcloses.js";
import { useCreateParam, useHashParam } from "./hashparams.js";
import { NewProjectDialog, type NewProjectDialogProps } from "./NewProjectDialog.js";
import { ProjectEdit } from "./ProjectEdit.js";
import { markLetter, markStyle } from "./ProjectMark.js";
import { useProjectOps } from "./projectops.js";
import { projectMenu } from "./projectmenu.js";
import { ProjectPane } from "./ProjectPane.js";
import { attentionOf, chatsOf, groupWords, lastMoved, projectGroups, statusChip, useFailingJobs } from "./projectstate.js";
import { hrefFor } from "./routes.js";
import { goBack, replaceHash } from "./navhistory.js";

/**
 * Projects as cards, because each has a figure: the mark, the name over one
 * line of its kind and what it is for, then the figure a page offers (else
 * what it holds) and when it last moved, so every card is one height with nothing
 * hollow in it; the whole of what it is for is in its details. A card says when it wants the owner
 * and is otherwise quiet. Its name, a link over the whole card, opens the
 * project; Details (or Space) opens the kit's pane beside the cards, and
 * the list's keys walk them.
 *
 * On a phone each is the kit's `Tile`: the mark, the name alone on its line,
 * one line of kind, what it holds and when it moved, and a third line only
 * when it wants the owner. What it is for and Details are a long press away
 * (`useHeldMenu`), with the verbs the pane and a project's own ⋯ have.
 */

export interface ProjectsPageProps {
  projects: Project[];
  pagesByProject: Map<string, PageSummary[]>;
  /** Every conversation, so a card can count its chats and say when one is working or waiting. */
  conversations: Conversation[];
  /** Every job, so a card can say one of its own is failing. */
  crons: CronJob[];
  onOpen: (slug: string) => void;
  /** An empty project of the owner's own, with nothing in it until they or KOS put something there. */
  onCreate?: NewProjectDialogProps["onCreate"];
  onDelete: (slug: string) => Promise<void>;
  /** A job's form; with no job, a new one for the project named. */
  onEditCron: (job?: CronJob, projectSlug?: string) => void;
  /** A project was changed: the lists the rest of the dashboard holds are read again. */
  onChanged: () => void | Promise<void>;
  /** The projects have not been read yet: where the cards will be, never "No projects yet". */
  loading?: boolean;
}

/** How many of a thing, in words, or nothing when there are none. */
const many = (n: number, one: string): string | null => (n > 0 ? `${n} ${n === 1 ? one : `${one}s`}` : null);

export function ProjectsPage({ projects, pagesByProject, conversations, crons, onOpen, onCreate, onDelete, onEditCron, onChanged, loading = false }: ProjectsPageProps): ReactElement {
  const [query, setQuery] = useState("");
  const [making, setMaking] = useState(false);
  useCreateParam(() => setMaking(true), Boolean(onCreate));
  const failing = useFailingJobs();
  const ops = useProjectOps(onChanged);
  const mode = usePaneMode();
  const list = useRef<HTMLDivElement>(null);
  /** The project whose details were asked for by the address (`#/projects?details=bakery`, a long press in the chats): the page was come to for them, so their Back leaves it. */
  const [asked] = useHashParam("details");
  const [shown, setShown] = useState<string | null>(asked ?? null);
  const was = useRef(asked);
  useEffect(() => {
    const before = was.current;
    was.current = asked;
    setShown((slug) => asked ?? (slug === before ? null : slug));
  }, [asked]);
  // Another opened, or none: the page is what is looked at now, and its address says no project.
  useEffect(() => {
    if (asked && shown !== asked) replaceHash(hrefFor({ name: "projects" }));
  }, [shown]);
  /** The one being edited, and where the keys are. */
  const [editing, setEditing] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [deleting, setDeleting] = useState(false);

  // KOS's own (Maintenance) is not the owner's work: it is not counted, and
  // is kept in a group of its own after theirs, as the chats rail keeps it at its foot.
  const owned = projects.filter((p) => p.type !== "system");
  const groups = useMemo(() => projectGroups(projects, query), [projects, query]);
  const ids = useMemo(() => groups.flatMap(([, items]) => items.map((p) => p.slug)), [groups]);
  /** How many the page lists, KOS's own among them: on a phone the bar's count is what is under it. */
  const shownCount = ids.length;
  const shownProject = shown === null ? undefined : projects.find((p) => p.slug === shown);
  const keyAt = current !== null && ids.includes(current) ? current : (ids[0] ?? null);

  // The pane's project gone (deleted here or elsewhere): the pane goes with it.
  useEffect(() => {
    if (shown !== null && !loading && !shownProject) setShown(null);
  }, [shown, loading, shownProject]);
  // What the pane holds beyond the card, read as it opens and again when the project changes.
  const stamp = shownProject ? `${shownProject.slug}:${shownProject.lastTouchedAt}:${shownProject.status}` : null;
  useEffect(() => {
    if (shown === null) return;
    let stale = false;
    void api
      .projectDetail(shown)
      .then((d) => !stale && setDetail(d))
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [shown, stamp]);

  const focusCard = useCallback((slug: string | null): void => {
    requestAnimationFrame(() => {
      const card = [...(list.current?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [])].find((el) => el.dataset.rowId === slug);
      card?.querySelector<HTMLElement>("[data-row-main]")?.focus();
    });
  }, []);
  const close = useCallback((): void => {
    if (shown !== null && shown === asked) return goBack(hrefFor({ name: "projects" }));
    if (shown !== null) {
      setCurrent(shown);
      focusCard(shown);
    }
    setShown(null);
  }, [shown, asked, focusCard]);
  useBackCloses(shownProject !== undefined && shown !== asked && mode !== "beside", close);

  useListKeys({
    ids,
    current,
    setCurrent,
    list,
    enabled: !(mode === "page" && shownProject) && editing === null && !making,
    onOpen,
    onPreview: (slug) => setShown((was) => (was === slug ? null : slug)),
    onEdit: (slug) => projects.find((p) => p.slug === slug)?.type !== "system" && setEditing(slug),
    onEscape: () => {
      if (shown === null) return false;
      close();
      return true;
    },
  });

  const remove = (slug: string): void => {
    setDeleting(true);
    void onDelete(slug)
      .then(() => setShown(null))
      // The refusal is said by whoever deletes; the pane stays on the project it could not delete.
      .catch(() => undefined)
      .finally(() => setDeleting(false));
  };

  // Status heads only where the owner's own fall into more than one.
  const several = groups.filter(([group]) => group !== "system").length > 1;
  /** The most columns the cards take: the largest group's, so it fills its rows and the rest are on its grid. */
  const grid = { "--cards": Math.max(2, ...groups.map(([, items]) => items.length)) } as CSSProperties;
  const phone = useSheetMode();
  const held = useHeldMenu((slug) => {
    const p = projects.find((each) => each.slug === slug);
    if (!p) return undefined;
    const mark = <span className="hero-mark hero-mark--sm hero-mark--letter project-tile-mark" style={markStyle(p.slug, p.colour)}>{markLetter(p.name)}</span>;
    return projectMenu(p, mark, {
      open: () => onOpen(p.slug),
      details: () => setShown(p.slug),
      edit: () => setEditing(p.slug),
      schedule: () => onEditCron(undefined, p.slug),
      status: (status) => void ops.setStatus(p, status),
      remove: () => remove(p.slug),
    });
  });

  const cardOf = (p: Project): ReactElement => {
    const live = (pagesByProject.get(p.slug) ?? []).filter((pg) => pg.trashedAt === undefined);
    const headline = live.find((pg) => pg.headline);
    const chip = attentionOf(p.slug, conversations, crons, failing) ?? statusChip(p.status);
    const holds = [many(chatsOf(conversations, p.slug).length, "chat"), many(p.tableCount ?? 0, "table"), many(live.length, "artifact")].filter(Boolean);
    const why = chip && "why" in chip ? chip.why : undefined;
    if (phone) {
      // A state its group's head already says (Paused, Archived) is not said again on each tile.
      const said = chip && (why || !several);
      return (
        <Tile
          key={p.slug}
          id={p.slug}
          title={p.name}
          href={hrefFor({ name: "project", slug: p.slug })}
          current={keyAt === p.slug}
          onFocus={setCurrent}
          held={held.held === p.slug}
          quiet={p.status === "archived"}
          lead={
            <span className="hero-mark hero-mark--sm hero-mark--letter project-tile-mark" aria-hidden="true" style={markStyle(p.slug, p.colour)}>
              {markLetter(p.name)}
            </span>
          }
          meta={[kindWord(p.type), ...holds]}
          time={<When at={lastMoved(p, conversations)} />}
          {...(said
            ? {
                tone: chip.tone === "failed" ? "danger" : chip.tone === "warn" || chip.tone === "needs" ? "warn" : "muted",
                note: (
                  <>
                    <StatusChip tone={chip.tone} word={chip.word} quiet />
                    {why && <span>{why}</span>}
                  </>
                ),
              }
            : {})}
        >
          <HoldMore id={p.slug} name={p.name} menu={held} />
        </Tile>
      );
    }
    return (
      <li key={p.slug} className={`card card--opens project-card${shown === p.slug ? " is-open" : ""}`} data-row-id={p.slug}>
        <div className="project-card-head">
          <span className="hero-mark hero-mark--sm hero-mark--letter" aria-hidden="true" style={markStyle(p.slug, p.colour)}>
            {markLetter(p.name)}
          </span>
          <div className="project-card-titles">
            {/* The card is the project: its name is the link, stretched over the card, so a press anywhere opens it and a modified one opens a tab. */}
            <a className="card-name project-card-link" data-row-main="" tabIndex={keyAt === p.slug ? 0 : -1} href={hrefFor({ name: "project", slug: p.slug })} onFocus={() => setCurrent(p.slug)}>
              {p.name}
            </a>
            {/* Why, in words on the card: a title is out of reach of a keyboard and a finger. */}
            {why ? (
              <span className="project-card-sub project-card-why">{why}</span>
            ) : (
              <span className="project-card-sub">
                <span>{p.module ? `${kindWord(p.type)} · from ${p.module}` : kindWord(p.type)}</span>
                {p.description && (
                  <>
                    {" · "}
                    <span className="project-card-desc">{p.description}</span>
                  </>
                )}
              </span>
            )}
          </div>
          {chip && <StatusChip tone={chip.tone} word={chip.word} quiet />}
        </div>
        <div className="project-card-foot">
          {headline?.headline ? (
            // The figure a page offers, so the card answers a question before it is opened.
            <a className="project-headline" href={hrefFor({ name: "page", id: headline.id })}>
              <span className="project-headline-value">{String(headline.headline.value)}</span> {headline.headline.label}
            </a>
          ) : (
            <span className="project-card-holds">{holds.length > 0 ? holds.join(" · ") : "Empty"}</span>
          )}
          <span className="project-card-time">
            <When at={lastMoved(p, conversations)} />
          </span>
          <button type="button" className="btn btn--sm btn--ghost project-card-details" tabIndex={-1} aria-expanded={shown === p.slug} onClick={() => setShown((was) => (was === p.slug ? null : p.slug))} aria-label={`Details of ${p.name}`}>
            Details
          </button>
        </div>
      </li>
    );
  };

  const barCount = phone ? shownCount : owned.length;
  const editingProject = editing === null ? null : (projects.find((p) => p.slug === editing) ?? null);
  return (
    <div className="projects-page" ref={list}>
      <ListLayout
        mode={mode}
        bar={
          <PageBar
            title="Projects"
            {...(loading ? {} : { count: barCount })}
            search={{ value: query, onChange: setQuery, noun: "projects", onEscape: () => focusCard(keyAt) }}
            primary={onCreate && <NewButton label="New project" onClick={() => setMaking(true)} />}
          />
        }
        pane={
          shownProject && (
            <ProjectPane
              project={shownProject}
              detail={detail?.project.slug === shownProject.slug ? detail : null}
              crons={crons}
              failing={failing}
              attention={attentionOf(shownProject.slug, conversations, crons, failing)}
              busy={ops.busy || deleting}
              onClose={close}
              onEdit={() => setEditing(shownProject.slug)}
              onStatus={(status) => void ops.setStatus(shownProject, status)}
              {...(shownProject.type !== "system" ? { onDelete: () => remove(shownProject.slug) } : {})}
              onEditCron={onEditCron}
            />
          )
        }
      >
        {(phone && !loading ? shownCount === 0 && !query.trim() : owned.length === 0) && (
          <EmptyState loading={loading} shape="cards" title="No projects yet" />
        )}
        {query.trim() && groups.length === 0 && <EmptyState query={{ noun: "projects", onClear: () => setQuery("") }} />}

        {groups.map(([group, items]) => (
          <section key={group} className="projects-group" aria-label={group === "system" || several ? groupWords(group) : "Projects"}>
            {(several || group === "system") && <GroupHead title={groupWords(group)} count={items.length} said={items.length === barCount} />}
            <ul className={`project-grid arrive${phone ? " tiles" : ""}`} style={grid} {...(phone ? held.area : {})}>
              {items.map(cardOf)}
            </ul>
          </section>
        ))}
      </ListLayout>

      {held.menu}
      {onCreate && <NewProjectDialog open={making} onClose={() => setMaking(false)} onCreate={onCreate} taken={projects.map((p) => p.name)} />}
      <ProjectEdit project={editingProject} taken={projects.map((p) => p.name)} onSave={ops.save} onClose={() => setEditing(null)} />
    </div>
  );
}
