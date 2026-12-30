import { ChipBar, type ChipOption, Chips, Count, EmptyState, Face, GroupHead, heldItems, Menu, NavIcon, NotFound, NewButton, PageBar, Row, RowsLoading, Skeleton, useHeldMenu, useSheetMode, When, type HeldMenu, Leaves } from "@kos/kit";
import { SPAN_COLUMNS, WORKSPACE_SCOPE, sameAnchor, type ArtifactKind, type HtmlPage, type PartAnchor, type WidgetOutline, timeWords } from "@kos/shared";
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type Ref } from "react";
import { AnimatePresence } from "motion/react";

import { api, HttpError, type AnchorPlace, type AnyPagePayload, type ArtifactSummary, type PageSummary, type PageVersion, type Project } from "./api.js";
import { hashParam } from "./hashparams.js";
import { chatIdOf, KIND_WORD, ownerOf, type ArtifactOwner } from "./artifactowner.js";
import { Drawer } from "./Drawer.js";
import { ProjectMark } from "./ProjectMark.js";
import { VersionList } from "./PageHistory.js";
import type { Route } from "./routes.js";
import { Select, type SelectOption } from "./Select.js";
import { ArtifactHead, ArtifactMenu, type MenuItem } from "./ArtifactHead.js";
import { emptyWords, TrashNotice, useArtifactOps, type ArtifactChange } from "./ArtifactManage.js";
import { TrashList } from "./ArtifactTrash.js";
import { ConfirmButton, ConfirmRow } from "./kit.js";
import { NewArtifactDialog, type NewArtifactProps } from "./NewArtifact.js";
import { DeckPresenter } from "./DeckPresenter.js";
import { openAudience, presentSession } from "./presentlink.js";
import { offOwnLayer, sender } from "./navhistory.js";
import { chatShown, hrefFor } from "./routes.js";
import { ArtifactPage, type ArtifactHandle, type DeckView, type EditState } from "./widgets/ArtifactPage.js";
import { ArtifactAsk, type AskHandle, type Picked } from "./ArtifactAsk.js";
import { ArtifactNotes } from "./ArtifactNotes.js";
import { Signed } from "./signed.js";
import { socket } from "./socket.js";
import { useDashboardTheme } from "./theme.js";

/**
 * Everything KOS has made for the owner, in one place: pages, docs, decks and
 * sheets, across every project and the workspace.
 *
 * Each card shows the artifact as it last looked: the capture artifacts.check
 * keeps (desktop width, in the dashboard's theme). Not a live render: a
 * gallery of live frames would start every artifact's runtime and queries at
 * once, to draw stamps. A capture costs nothing to show; one that is missing
 * or older than the artifact is redrawn here, one at a time, in the
 * background, and until then the card shows its kind.
 */

const KINDS: readonly ChipOption<ArtifactKind | "all">[] = [
  ["all", "All"],
  ["page", "Pages"],
  ["doc", "Docs"],
  ["deck", "Decks"],
  ["sheet", "Sheets"],
];

/** The project filter's "every project": like WORKSPACE_SCOPE, never a slug. */
const ALL_PROJECTS = "@all";
/** The owner filter's value for a blob: never a project's slug, which has no colon. */
const BLOB_PREFIX = "blob:";
/** An artifact's owner as the filter names it: a project's slug, a blob by its id (a removed one apart from a later one of its name), or the workspace. */
const ownerValue = (a: Pick<PageSummary, "projectSlug" | "blob" | "blobId">): string => (a.blob ? `${BLOB_PREFIX}${a.blobId ?? a.blob}` : a.projectSlug ?? WORKSPACE_SCOPE);

/** How many missing or stale captures one visit redraws: each is a few seconds of Chrome. */
const REDRAW_MAX = 8;

/** An older widget-spec page: listed with the rest, but never drawn by artifacts.check, so never redrawn. */
const isWidgetPage = (a: { kind: string }): boolean => a.kind !== "html";

const isStale = (a: ArtifactSummary): boolean => !isWidgetPage(a) && (!a.capturedAt || a.capturedAt < a.updatedAt);

/** An older widget page's kind, in its tag: short, as the others are; its title says the rest. */
export const WIDGET_PAGE_TAG = "Widgets";
const WIDGET_PAGE_HINT = "An older widget page, made before artifacts; KOS can convert it";

/** What the viewer says of an older widget page. */
const WIDGET_PAGE_WORDS = "This is an older widget page; open it from its project.";

/** The words the gallery's search looks in. */
const haystack = (a: ArtifactSummary, project: string): string => `${a.title} ${a.description ?? ""} ${project}`.toLowerCase();

/** How the gallery is laid out: one grid, newest first, or a section per owner. */
type Grouping = "recent" | "project";
const GROUPINGS: SelectOption[] = [
  { value: "recent", label: "Recent" },
  { value: "project", label: "By owner" },
];

/** How many cards the loading gallery draws in their place. */
const SKELETONS = 6;

/** An artifact's kind as its card says it: its word, or an older widget page's tag. */
const kindWord = (a: ArtifactSummary): string => (isWidgetPage(a) ? WIDGET_PAGE_TAG : KIND_WORD[a.artifactKind]);

/**
 * One artifact in the gallery: its capture at a fixed 16:10, its title, a
 * line of description when it has one, then one quiet line of kind, owner and
 * time. Its menu sits over the capture's corner, beside the card's button.
 */
export function ArtifactCard({ a, projects, theme, onOpen, menu }: { a: ArtifactSummary; /** Every project, to name its owner; none where the page is its owner's own. */ projects?: Project[]; theme: "light" | "dark"; onOpen: () => void; /** Its verbs, over the capture's corner; none where the card only opens (a project's page). */ menu?: MenuItem[] }): ReactElement {
  return (
    <div className="artifact-card-wrap">
      <button type="button" className="artifact-card" onClick={onOpen}>
        <ArtifactThumb a={a} theme={theme} />
        <span className="artifact-card-body">
          <span className="artifact-card-title">{a.title}</span>
          {a.description && <span className="artifact-card-desc">{a.description}</span>}
          <span className="artifact-card-meta">
            <span className="artifact-card-kind" {...(isWidgetPage(a) ? { title: WIDGET_PAGE_HINT } : {})}>
              {kindWord(a)}
            </span>
            {projects && (
              <span className="artifact-card-owner">
                <OwnerMark record={a} projects={projects} />
              </span>
            )}
            <span className="artifact-card-time"><When at={a.updatedAt} /></span>
          </span>
        </span>
      </button>
      {/* Beside the card's button, not in it: a button holds no other. */}
      {menu && <ArtifactMenu className="artifact-card-menu" name={a.title} items={menu} />}
    </div>
  );
}

/** An artifact's capture, an older widget page's outline, or its kind's mark. */
export function ArtifactThumb({ a, theme }: { a: ArtifactSummary; theme: "light" | "dark" }): ReactElement {
  return (
    <span className="artifact-thumb" data-kind={a.artifactKind}>
      {a.capturedAt ? (
        <Signed url={`/api/artifacts/${encodeURIComponent(a.id)}/thumb?theme=${theme}&v=${Math.round(a.capturedAt)}`}>{(src, again) => <img src={src} alt="" loading="lazy" onError={again} />}</Signed>
      ) : a.outline?.length ? (
        <WidgetOutlineThumb outline={a.outline} />
      ) : (
        <span className="artifact-thumb-mark">
          <NavIcon name={a.artifactKind} />
        </span>
      )}
    </span>
  );
}

/**
 * One artifact on a phone: the kit's row, its kind's mark, the title and when,
 * then one line of kind and owner. No ⋯ on it: its verbs are a long press away
 * (`held`, the gallery's menu).
 */
function ArtifactRow({ a, projects, onOpen, held }: { a: ArtifactSummary; projects: Project[]; onOpen: () => void; held: HeldMenu }): ReactElement {
  return (
    <Row
      id={a.id}
      title={a.title}
      size="two"
      lead={<NavIcon name={a.artifactKind} />}
      tone="muted"
      meta={[
        kindWord(a),
        <span key="owner" className="artifact-row-owner">
          <OwnerMark record={a} projects={projects} />
        </span>,
      ]}
      time={<When at={a.trashedAt ?? a.updatedAt} />}
      onOpen={onOpen}
      {...held.row(a.id)}
    />
  );
}

/**
 * An older widget page, which artifacts.check never draws, as the shape its
 * spec gives it: a title, then each widget in its width on the page's twelve
 * columns, marked by its type. Drawn in the theme's own lines, so it reads as
 * a quiet sketch of the page rather than a broken capture.
 */
function WidgetOutlineThumb({ outline }: { outline: WidgetOutline[] }): ReactElement {
  return (
    <span className="artifact-outline" aria-hidden="true">
      <span className="artifact-outline-title" />
      <span className="artifact-outline-grid">
        {outline.map((w, i) => (
          <span key={i} className="artifact-outline-cell" data-type={w.type} style={{ gridColumn: `span ${SPAN_COLUMNS[w.span]}` }} />
        ))}
      </span>
    </span>
  );
}

function CardGrid({ items, label, rows, children }: { items: ArtifactSummary[]; label: string; /** A phone: the kit's rows, each its own item. */ rows: boolean; children: (a: ArtifactSummary) => ReactElement }): ReactElement {
  if (rows)
    return (
      <ul className="list-rows arrive" aria-label={label}>
        {items.map(children)}
      </ul>
    );
  return (
    <ul className="artifact-grid arrive" aria-label={label}>
      {items.map((a) => (
        <li key={a.id}>{children(a)}</li>
      ))}
    </ul>
  );
}

/** The gallery's two views: what is in use, and what the owner put in the trash. */
export type View = "all" | "trash";

const newestFirst = (items: ArtifactSummary[]): ArtifactSummary[] => [...items].sort((a, b) => b.updatedAt - a.updatedAt);
const trashedFirst = (items: ArtifactSummary[]): ArtifactSummary[] => [...items].sort((a, b) => (b.trashedAt ?? 0) - (a.trashedAt ?? 0));

export function ArtifactsPage({
  projects,
  onOpen,
  onAsked,
  onAskFailed,
  trash: inTrashRoute = false,
  onView,
  back,
}: {
  projects: Project[];
  onOpen: (id: string) => void;
  /** The trash, by the address (#/artifacts/trash). */
  trash?: boolean;
  /** Go to the gallery or its trash: by the address when the dashboard holds it, so Back leaves the trash. */
  onView?: (view: View) => void;
  /** The trash's back, when it was opened from another page. */
  back?: { label: string; onBack: () => void };
  /** New artifact's request went to the owner's chat: go there. Without it there is no New artifact. */
  onAsked?: NewArtifactProps["onAsked"];
  onAskFailed?: NewArtifactProps["onAskFailed"];
}): ReactElement {
  const theme = useDashboardTheme();
  const [list, setList] = useState<ArtifactSummary[]>();
  const [trash, setTrash] = useState<ArtifactSummary[]>();
  const [view, setView] = useState<View>(inTrashRoute ? "trash" : "all");
  const [error, setError] = useState<string>();
  /** What was just put in the trash, with a way to take it back. */
  const [trashed, setTrashed] = useState<ArtifactSummary>();
  const [kind, setKind] = useState<ArtifactKind | "all">("all");
  // One owner's, when the address asks for it (`?owner=<slug>`, a project's All); the select changes it from there.
  const [project, setProject] = useState(() => hashParam(window.location.hash, "owner") ?? ALL_PROJECTS);
  const [query, setQuery] = useState("");
  const [grouping, setGrouping] = useState<Grouping>("recent");
  const [making, setMaking] = useState(false);
  /** A phone's sheet of owners, asked for from the bar's ⋯. */
  const [picking, setPicking] = useState(false);
  const bySlug = useMemo(() => new Map(projects.map((p) => [p.slug, p])), [projects]);

  useEffect(() => {
    let stale = false;
    const failed = (err: unknown): void => void (!stale && setError(err instanceof Error ? err.message : String(err)));
    api
      .artifacts()
      .then((got) => !stale && setList(newestFirst(got)))
      .catch(failed);
    // The trash is a view beside the gallery: one that cannot be read is shown empty rather than as the gallery's error.
    api
      .trashedArtifacts()
      .then((got) => !stale && setTrash(trashedFirst(got)))
      .catch(() => !stale && setTrash([]));
    return () => {
      stale = true;
    };
  }, []);

  // Each change lands where it belongs: a rename or a move in place, a copy at the top, the trash and back between the two lists.
  const changed = (change: ArtifactChange): void => {
    setError(undefined);
    const without = (items: ArtifactSummary[] | undefined, id: string): ArtifactSummary[] => (items ?? []).filter((a) => a.id !== id);
    const known = [...(list ?? []), ...(trash ?? [])].find((a) => a.id === (change.op === "delete" ? change.id : change.record.id));
    if (change.op === "delete") return setTrash((t) => without(t, change.id));
    // A record from a write carries no capture; the one the list had is kept, and redrawn when older than the change.
    const next: ArtifactSummary = { ...change.record, ...(known?.capturedAt ? { capturedAt: known.capturedAt } : {}) };
    if (change.op === "duplicate") return setList((l) => newestFirst([next, ...(l ?? [])]));
    if (change.op === "trash") {
      setList((l) => without(l, next.id));
      setTrash((t) => trashedFirst([next, ...without(t, next.id)]));
      return setTrashed(next);
    }
    if (change.op === "restore") {
      setTrash((t) => without(t, next.id));
      setTrashed(undefined);
      return setList((l) => newestFirst([next, ...without(l, next.id)]));
    }
    setList((l) => newestFirst((l ?? []).map((a) => (a.id === next.id ? next : a))));
  };
  const ops = useArtifactOps({ projects, onChanged: changed, onError: setError });

  // Redraw what has no capture, or an old one, one at a time, newest first,
  // and no more than REDRAW_MAX in a visit: each redraw updates the list,
  // which runs this again, so the count is kept across runs, not per run.
  // What is in the trash is left as it was drawn.
  const redrawn = useRef(new Set<string>());
  useEffect(() => {
    if (!list) return;
    let stopped = false;
    const todo = list.filter((a) => isStale(a) && !redrawn.current.has(a.id));
    void (async () => {
      for (const a of todo) {
        if (stopped || redrawn.current.size >= REDRAW_MAX) return;
        redrawn.current.add(a.id);
        const got = await api.checkArtifact(a.id).catch(() => undefined);
        if (!stopped && got?.capturedAt) setList((l) => l?.map((x) => (x.id === a.id ? { ...x, capturedAt: got.capturedAt } : x)));
      }
    })();
    return () => {
      stopped = true;
    };
  }, [list]);

  const inTrash = view === "trash";
  const source = inTrash ? trash : list;
  // Every filter but the kind's, so each kind chip can say how many it would show.
  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (source ?? []).filter(
      (a) =>
        (project === ALL_PROJECTS || ownerValue(a) === project) &&
        (!q || haystack(a, ownerName(a, projects)).includes(q)),
    );
  }, [source, project, projects, query]);
  const shown = useMemo(() => matching.filter((a) => kind === "all" || a.artifactKind === kind), [kind, matching]);
  // A kind there is none of is left out; one there is stays while a search shows none of it, its count saying so.
  const kinds = useMemo(
    () =>
      KINDS.flatMap(([value, word]): ChipOption<ArtifactKind | "all">[] => {
        const n = value === "all" ? matching.length : matching.filter((a) => a.artifactKind === value).length;
        const held = value === "all" || value === kind || (source ?? []).some((a) => a.artifactKind === value);
        // All's figure is the bar's only while no search or project narrows it.
        return held ? [[value, <>{word}<Count n={n} said={value === "all" && n === source?.length} /></>]] : [];
      }),
    [matching, kind, source],
  );

  const owners = useMemo(() => {
    const slugs = [...new Set((source ?? []).flatMap((a) => (a.projectSlug ? [a.projectSlug] : [])))];
    const blobs = [...new Map((source ?? []).flatMap((a) => (a.blob ? [[ownerValue(a), a] as const] : []))).values()].sort((a, b) => ownerName(a, projects).localeCompare(ownerName(b, projects)));
    return [
      { value: ALL_PROJECTS, label: "All owners" },
      ...((source ?? []).some((a) => a.projectSlug === null && !a.blob) ? [{ value: WORKSPACE_SCOPE, label: "Workspace" }] : []),
      ...slugs
        .map((s) => ({ value: s, label: bySlug.get(s)?.name ?? s, icon: <ProjectMark slug={s} name={bySlug.get(s)?.name ?? s} colour={bySlug.get(s)?.colour} /> }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      ...blobs.map((b) => ({ value: ownerValue(b), label: ownerName(b, projects), icon: <Face seed={b.blob!} size={14} /> })),
    ];
  }, [source, bySlug, projects]);

  // A section per owner, the one touched most recently first, and the workspace's own last.
  const groups = useMemo(() => {
    const by = new Map<string, ArtifactSummary[]>();
    for (const a of shown) by.set(ownerValue(a), [...(by.get(ownerValue(a)) ?? []), a]);
    const latest = (items: ArtifactSummary[]): number => Math.max(...items.map((a) => a.updatedAt));
    const last = (items: ArtifactSummary[]): number => (ownerValue(items[0]!) === WORKSPACE_SCOPE ? 1 : 0);
    return [...by.values()].sort((a, b) => last(a) - last(b) || latest(b) - latest(a));
  }, [shown]);

  const clearFilters = (): void => {
    setKind("all");
    setProject(ALL_PROJECTS);
    setQuery("");
  };
  // A phone: rows, and what a card's ⋯ holds is a long press away, the same items by the same calls.
  const phone = useSheetMode();
  const held = useHeldMenu((id) => {
    const a = (source ?? []).find((each) => each.id === id);
    if (!a) return undefined;
    const verbs = ops.items(a);
    const asks = verbs.filter((item) => item.confirm);
    return {
      label: a.title,
      mark: <NavIcon name={a.artifactKind} />,
      // While one is on its way no other is sent, as the card's own buttons hold.
      items: heldItems([{ label: "Open", act: () => onOpen(a.id) }, ...verbs.filter((item) => !item.confirm && !item.danger).map((item) => ({ ...item, divided: false, disabled: ops.busy }))], { danger: verbs.filter((item) => !item.confirm && item.danger).map((item) => ({ ...item, disabled: ops.busy })) }),
      rows: asks.map((item) => <ConfirmRow key={item.label} label={item.label} text={item.confirm!} disabled={ops.busy} onConfirm={item.act} />),
    };
  });
  const card = (a: ArtifactSummary): ReactElement =>
    phone ? <ArtifactRow key={a.id} a={a} projects={projects} onOpen={() => onOpen(a.id)} held={held} /> : <ArtifactCard a={a} projects={projects} theme={theme} onOpen={() => onOpen(a.id)} menu={ops.items(a)} />;
  const show = (next: View): void => {
    if (onView) return onView(next);
    setView(next);
    clearFilters();
    setTrashed(undefined);
  };
  const newArtifact = onAsked ? <NewButton label="New artifact" onClick={() => setMaking(true)} /> : null;
  const actions = inTrash ? (
    <>
      {trash && trash.length > 0 && (
        // Everything in the trash, said so when the filters hide some of it.
        <ConfirmButton className="btn btn--danger" label="Empty trash" text={emptyWords(trash.length, trash.length - shown.length)} disabled={ops.busy} onConfirm={() => ops.empty(trash)} />
      )}
    </>
  ) : undefined;

  return (
    <div className={inTrash ? "artifacts is-trash" : "artifacts"}>
      <PageBar
        title={inTrash ? "Trash" : "Artifacts"}
        {...(inTrash ? { crumbs: [{ label: "Artifacts", href: "#/artifacts", onClick: () => show("all") }], ...(back ? { back } : phone ? { back: { label: "Back to Artifacts", onBack: () => show("all") } } : {}) } : {})}
        // A phone counts what there is: none is what the page itself says.
        {...(source && (!phone || source.length > 0) ? { count: source.length } : {})}
        search={{ value: query, onChange: setQuery, noun: inTrash ? "the trash" : "artifacts" }}
        actions={actions}
        primary={!inTrash && newArtifact}
        {...(phone && !inTrash
          ? {
              menu: [
                ...(source && source.length > 0 ? [{ label: "By project", act: () => setGrouping((g) => (g === "project" ? "recent" : "project")), checked: grouping === "project", toggle: true }] : []),
                ...(owners.length > 2 ? [{ label: "One project…", act: () => setPicking(true) }] : []),
                { label: "Trash", act: () => show("trash") },
              ],
            }
          : {})}
      />
      <Menu open={picking} onClose={() => setPicking(false)} label="One project" at={{ x: 0, y: 0 }} items={owners.map((o) => ({ id: o.value, label: o.label, act: () => setProject(o.value), checked: o.value === project }))} />
      {trashed && !inTrash && (
        <div className="ops-alert artifact-preview" role="status">
          <span>“{trashed.title}” is in the trash.</span>
          <span className="artifact-preview-acts">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => show("trash")}>
              Open the trash
            </button>
            <button type="button" className="btn btn--sm" disabled={ops.busy} onClick={() => ops.restore(trashed)}>
              Undo
            </button>
          </span>
        </div>
      )}
      {phone && source && source.length > 0 && <ChipBar options={kinds} value={kind} onChange={setKind} label="Kind" />}
      {/* Narrowed to one owner, a phone says whose under the chips, and All is the way back. */}
      {phone && project !== ALL_PROJECTS && (
        <GroupHead
          title={owners.find((o) => o.value === project)?.label ?? project}
          action={
            <button type="button" className="link" onClick={() => setProject(ALL_PROJECTS)}>
              All
            </button>
          }
        />
      )}
      {!phone && ((source && source.length > 0) || !inTrash) && (
        <div className="artifacts-bar" data-heads="" role="toolbar" aria-label="Filters">
          {source && source.length > 0 && <Chips options={kinds} selected={kind} onChoose={setKind} label="Kind" small scroll />}
          <div className="artifacts-bar-end">
            {owners.length > 2 && <Select className="artifacts-select" value={project} options={owners} onChange={setProject} label="Owner" />}
            {!inTrash && source && source.length > 0 && <Select className="artifacts-select" value={grouping} options={GROUPINGS} onChange={(g) => setGrouping(g as Grouping)} label="Group" />}
            {!inTrash && (
              <button type="button" className="btn btn--ghost btn--sm artifacts-trash" onClick={() => show("trash")}>
                <NavIcon name="trash" />
                Trash
                {trash && trash.length > 0 && <Count n={trash.length} />}
              </button>
            )}
          </div>
        </div>
      )}
      {error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      )}
      {!source && !error && phone && <RowsLoading label="Artifacts" />}
      {!source && !error && !phone && (
        <ul className="artifact-grid" aria-label="Loading artifacts" aria-busy="true">
          {Array.from({ length: SKELETONS }, (_, i) => (
            <li key={i}>
              <span className="artifact-card artifact-card--loading">
                <Skeleton className="artifact-thumb" radius={0} height="auto" />
                <span className="artifact-card-body">
                  <Skeleton width="60%" height={14} />
                  <Skeleton width="40%" height={12} />
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {source && source.length === 0 &&
        (inTrash ? (
          <EmptyState title="The trash is empty" />
        ) : (
          <EmptyState title="No artifacts yet" action={newArtifact} />
        ))}
      {source && source.length > 0 && shown.length === 0 && <EmptyState query={{ noun: inTrash ? "items in the trash" : "artifacts", onClear: clearFilters }} />}
      {shown.length > 0 && inTrash && phone && (
        <CardGrid items={shown} label="Trash" rows>
          {card}
        </CardGrid>
      )}
      {shown.length > 0 && inTrash && !phone && (
        <TrashList items={shown} theme={theme} ops={ops} kindOf={kindWord} owner={(a) => <OwnerMark record={a} projects={projects} />} onOpen={onOpen} />
      )}
      {shown.length > 0 && !inTrash && grouping === "recent" && (
        <CardGrid items={shown} label="Artifacts" rows={phone}>
          {card}
        </CardGrid>
      )}
      {shown.length > 0 && !inTrash && grouping === "project" && (
        <div className="artifact-groups" role="list" aria-label="Artifacts">
          {groups.map((items) => (
            <section key={ownerValue(items[0]!)} className="artifact-group" role="listitem">
              <h2 className="label">
                {ownerName(items[0]!, projects)}
                <Count n={items.length} said={items.length === shown.length} />
              </h2>
              <CardGrid items={items} label={ownerName(items[0]!, projects)} rows={phone}>
                {card}
              </CardGrid>
            </section>
          ))}
        </div>
      )}
      {held.menu}
      {onAsked && <NewArtifactDialog open={making} projects={projects} onClose={() => setMaking(false)} onAsked={onAsked} onAskFailed={onAskFailed} />}
      {ops.dialogs}
    </div>
  );
}

/** KOS's own chat at the root, where a message with no chat named goes: the owner's Main, by the owner id this KOS is set up with. */
let rootChat: Promise<string> | undefined;
export function rootChatId(): Promise<string> {
  rootChat ??= api.settings().then((s) => `primary:${s.profile.ownerId}`);
  rootChat.catch(() => (rootChat = undefined));
  return rootChat;
}

/**
 * Where "Edit with KOS" takes the owner after asking: the project's
 * orchestrator's chat, the blob's page, or the root chat the request went to; the chat list when the root
 * chat cannot be named (the settings did not load), rather than nowhere.
 */
export async function chatOf(owner: ArtifactOwner): Promise<Route> {
  if (!owner) return rootChatId().then((id): Route => ({ name: "chats", id }), (): Route => ({ name: "chats" }));
  return "project" in owner ? { name: "project", slug: owner.project, id: `project:${owner.project}` } : { name: "blobs", blob: owner.blob };
}

/** Where an artifact's owner crumb goes: the project's own page, the blob's, or the root chat. */
export async function ownerPlace(owner: ArtifactOwner): Promise<Route> {
  return owner && "project" in owner ? { name: "project", slug: owner.project } : chatOf(owner);
}

/** Whether the route shows the owner's chat, where a request sent to it says its own failure; the root chat unnamed is not shown. */
export async function chatOpen(owner: ArtifactOwner, route: Route): Promise<boolean> {
  const chat = chatIdOf(owner) ?? (await rootChatId().catch(() => undefined));
  return chat !== undefined && chatShown(route) === chat;
}

/** An owner's mark and name, for a card, a row or the viewer's head. */
export function OwnerMark({ record, projects }: { record: Pick<PageSummary, "projectSlug" | "blob" | "blobRemoved">; projects: Project[] }): ReactElement {
  if (record.blob) {
    return (
      <>
        <Face seed={record.blob} size={16} />
        <span>{ownerName(record, projects)}</span>
      </>
    );
  }
  const project = record.projectSlug ? projects.find((p) => p.slug === record.projectSlug) : undefined;
  return (
    <>
      {record.projectSlug && <ProjectMark slug={record.projectSlug} name={project?.name ?? record.projectSlug} colour={project?.colour} />}
      <span>{record.projectSlug ? project?.name ?? record.projectSlug : "Workspace"}</span>
    </>
  );
}

/** An owner as a word. */
const ownerName = (r: Pick<PageSummary, "projectSlug" | "blob" | "blobRemoved">, projects: Project[]): string =>
  r.blob ? (r.blobRemoved ? `Removed blob: ${r.blob}` : r.blob) : r.projectSlug ? projects.find((p) => p.slug === r.projectSlug)?.name ?? r.projectSlug : "Workspace";

/** What "Convert with KOS" sends to the owning chat: rewrite the widget page as an artifact under the same id. */
export function convertRequest(record: PageSummary): string {
  return `Convert the older widget page @page:${record.id} ("${record.title}") into an artifact. Read it with artifacts.get, read artifacts.guide for the kind that fits (usually a page), and write it with artifacts.write as HTML under the same id, leaving project out so it stays in its project and keeps its versions. Keep what it shows and what it lets the owner change. Check it once with artifacts.check.`;
}

/**
 * One artifact, filling the page: a head that says what it is and holds what
 * can be done with it (ask KOS for a change in the chat that owns it, its
 * versions in a drawer with a way back, presenting for a deck, its project),
 * then the artifact itself, drawn as part of the page.
 */
/** What whoever shows the viewer can ask of it: finish the doc's editing before it goes. */
export interface ViewerHandle {
  /** True once done, false when the owner chose to stay with an edit not saved; `ask: false` lets it go without asking. */
  settle(ask?: boolean): Promise<boolean>;
}

/** Each viewer open now, so a move elsewhere in the dashboard finishes their editing first. */
const openViewers = new Set<ViewerHandle>();

/**
 * Go elsewhere from an open viewer (another artifact in its place, Back):
 * once it has finished its editing, and not at all when the owner chose to
 * stay with an edit that was not saved. A handler's, never an effect's: it
 * may ask.
 */
export function afterViewer(viewer: ViewerHandle | null, go: () => void): Promise<void> {
  return (viewer?.settle() ?? Promise.resolve(true)).then((ok) => {
    if (ok) go();
  });
}

/** Finish the editing of every open viewer: what a route change awaits, each capped as settle is; false when any owner chose to stay. */
export function settleOpenViewers(): Promise<boolean> {
  return Promise.all([...openViewers].map((v) => v.settle())).then((all) => all.every(Boolean));
}

export function ArtifactViewer({
  id,
  projects,
  onBack,
  backTo = "Artifacts",
  onOpenChat,
  onOpenOwner,
  initial,
  showBack,
  ref,
}: {
  id: string;
  projects: Project[];
  /** The artifact already loaded by whoever shows this, so it is not fetched twice. */
  initial?: AnyPagePayload;
  onBack: () => void;
  /** Where going back goes, as a place: "Artifacts", "Home", "the chat". */
  backTo?: string;
  /** Draw back even when the viewer was not opened from another page (shown in a chat's place, back is the chat). */
  showBack?: boolean;
  /** Go to the chat the request went to: the project's, the blob's, or KOS at the root. */
  onOpenChat: (owner: ArtifactOwner) => void;
  /** Go to whoever owns it: its project's page or its blob's. */
  onOpenOwner?: (owner: NonNullable<ArtifactOwner>) => void;
  ref?: Ref<ViewerHandle>;
}): ReactElement {
  const [record, setRecord] = useState<PageSummary>();
  const [page, setPage] = useState<HtmlPage>();
  const [error, setError] = useState<string>();
  /** There is no artifact by this id: said in words, never as the server's or under a head waiting for it. */
  const [missing, setMissing] = useState(false);
  const [older, setOlder] = useState(false);
  const [history, setHistory] = useState(false);
  // Picking a part for KOS, the part picked, and the notes beside the artifact.
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Picked>();
  const [notesOpen, setNotesOpen] = useState(false);
  /** The comments are a sheet with a Back entry of their own (a phone), not a panel beside the page. */
  const notesSheet = useSheetMode();
  const [noteCount, setNoteCount] = useState(0);
  const asker = useRef<AskHandle>(null);
  const main = useRef<HTMLDivElement>(null);
  /** An older version shown in place of the current one, to look at before restoring it. */
  const [preview, setPreview] = useState<{ version: PageVersion; page: HtmlPage }>();
  /** The copy just made of it, to go to. */
  const [copy, setCopy] = useState<PageSummary>();
  const frame = useRef<ArtifactHandle>(null);
  const head = useRef<HTMLElement>(null);
  // The frame's own controls, drawn in the head: a doc's editing, a deck's place.
  const [edit, setEdit] = useState<EditState>();
  const [deck, setDeck] = useState<DeckView>();
  // The presenter view, while it is open: its presentation's name, the audience window it opened, and where it began.
  const [presenter, setPresenter] = useState<{ id: string; session: string; audience: Window | null; start: number; count: number }>();
  // The newest version as saved, read when a restore is sent: the doc's own save just before it is the version it is made on.
  const latest = useRef<PageSummary | undefined>(undefined);
  const saved = (r: PageSummary): void => {
    latest.current = r;
    setRecord(r);
  };

  /*
   * The version the page drawn was read at: not the newest saved, which a
   * frame's own save moves on while the page it was opened with stays.
   */
  const pageAt = useRef<{ id: string; at: number } | undefined>(undefined);
  const show = (got: AnyPagePayload): void => {
    // The very version drawn, read again, keeps its frame: a deck does not start over. Anything newer is drawn anew.
    const same = pageAt.current?.id === got.record.id && pageAt.current.at === got.record.updatedAt;
    setPreview(undefined);
    saved(got.record);
    setOlder(got.kind !== "html");
    if (got.kind !== "html") return;
    pageAt.current = { id: got.record.id, at: got.record.updatedAt };
    setPage((was) => (same && was ? was : got.page));
  };
  const load = (): Promise<void> => api.anyPage(id).then(show);
  const failed = (err: unknown): void => {
    if (err instanceof HttpError && err.status === 404) setMissing(true);
    else setError(err instanceof Error ? err.message : String(err));
  };
  /** Whatever the doc has not saved is saved before the frame goes. */
  const settle = (ask = true): Promise<boolean> => frame.current?.settle(ask) ?? Promise.resolve(true);
  /** Goes on, and answers true, once whatever the doc has not saved is saved, unless the owner chose to stay with an edit that was not. */
  const then = (go: () => unknown): Promise<boolean> =>
    settle().then((ok) => {
      if (ok) go();
      return ok;
    });
  /** Leaves the artifact: the comments shut with it, a phone's sheet of them and its Back entry, in the one press. */
  const leave = (): void => {
    if (!notesOpen) return onBack();
    setNotesOpen(false);
    // Beside the page the panel holds no entry: nothing to step off first.
    if (notesSheet) offOwnLayer(onBack);
    else onBack();
  };
  const restore = (version: number): Promise<void> =>
    settle()
      .then((ok) => (ok ? api.pageRollback(id, version, latest.current?.updatedAt).then(load) : undefined));
  useImperativeHandle(ref, () => ({ settle }), []);
  // Known while open, so leaving for another route finishes its editing first.
  useEffect(() => {
    const me: ViewerHandle = { settle: (ask) => frame.current?.settle(ask) ?? Promise.resolve(true) };
    openViewers.add(me);
    return () => void openViewers.delete(me);
  }, []);

  // A new artifact in the same viewer (another one picked beside a chat): the one open finishes its editing first.
  useEffect(() => {
    setError(undefined);
    setMissing(false);
    setCopy(undefined);
    // Presenting was of the one before: it ends, and its audience window closes.
    setPresenter(undefined);
    if (initial?.record.id === id && !record) {
      show(initial);
      return;
    }
    // Another artifact was picked, its handler having asked the owner already: the one before only finishes.
    void settle(false)
      .then(() => load())
      .catch(failed);
  }, [id]);

  const whose = record ? ownerOf(record) : null;
  const owner = record ? ownerName(record, projects) : "Workspace";
  const trashed = record?.trashedAt !== undefined;

  const changed = (change: ArtifactChange): void => {
    setError(undefined);
    if (change.op === "delete") return leave();
    if (change.op === "duplicate") return setCopy(change.record);
    // In the trash the frame is only looked at: its editing goes with it.
    if (change.op === "trash") setEdit(undefined);
    saved(change.record);
  };
  const ops = useArtifactOps({ projects, onChanged: changed, onError: setError });
  // Whatever the doc has not saved is saved first, so a rename, a move or an export is made on the newest version.
  // The title is renamed in the bar itself; the dialog stays for the description.
  const manage = record ? ops.items(record, page).map((item) => ({ ...item, ...(item.label === "Rename…" && !older ? { label: "Edit description…" } : {}), act: () => then(item.act) })) : [];

  const convert = (): void => {
    if (!record?.projectSlug) return;
    void api.message(convertRequest(record), `project:${record.projectSlug}`).catch(() => undefined);
    onOpenChat({ project: record.projectSlug });
  };

  /*
   * The presenter view, from the owner's press: the audience window opens in
   * the same press (or the browser blocks it), and the deck is read again so
   * the presenter starts from the newest version, as the audience does.
   */
  const presentNotes = (artifact: string, at: DeckView): void => {
    const session = presentSession();
    setPresenter({ id: artifact, session, audience: openAudience(artifact, session), start: at.index, count: at.count });
    void load().catch(failed);
  };

  /** The part the owner picked, by id; its words read from the artifact's files, never the frame's. */
  /** The words for a place picked, read again from the artifact's files: marked removed when the artifact no longer holds it. */
  const reads = useRef(0);
  const describe = (anchor: PartAnchor): void => {
    // Only the newest read counts: an older answer arriving late is dropped.
    const seq = ++reads.current;
    const mine = (now: Picked | undefined): boolean => seq === reads.current && !!now && sameAnchor(now.anchor, anchor);
    api
      .anchorPlace(id, anchor)
      .then((place) => setPicked((now) => (mine(now) ? { anchor, place } : now)))
      // Removed only on the server's word that the artifact no longer holds it; a failed read keeps the chip as it was.
      .catch((err: unknown) => {
        if (err instanceof HttpError && err.status === 404) setPicked((now) => (mine(now) ? { anchor, place: { label: now!.place?.label ?? "The part picked", path: now!.place?.path ?? "", present: false } } : now));
      });
  };
  // The owner picked a part: its words, and their words next, in the bar.
  const pick = (anchor: PartAnchor | null): void => {
    if (!anchor) return;
    setPicked((now) => (now && sameAnchor(now.anchor, anchor) ? now : { anchor }));
    describe(anchor);
    asker.current?.focus();
  };
  const clearPick = (): void => {
    setPicked(undefined);
    frame.current?.mark(null);
  };
  /** Show a place on the page: a deck goes to its slide, anything else is outlined (dashed for a comment's, apart from the pick) and scrolled to. */
  const showPlace = (anchor: PartAnchor | undefined, place: AnchorPlace | undefined, parts: string[] = [], shown = false): void => {
    const slide = place?.index ?? (record?.artifactKind === "deck" && !anchor ? Number(/^Slide (\d+)$/.exec(parts[0] ?? "")?.[1] ?? 0) - 1 : -1);
    if (record?.artifactKind === "deck" && slide >= 0) frame.current?.go(slide);
    if (anchor) frame.current?.mark(anchor, { reveal: record?.artifactKind !== "deck", show: shown });
  };
  // Another artifact: nothing picked carries over.
  useEffect(() => {
    setPicking(false);
    setPicked(undefined);
  }, [id]);
  // Each new version, the owner's own saves too: the part picked may be gone.
  useEffect(() => {
    if (picked) describe(picked.anchor);
  }, [record?.updatedAt]);
  /*
   * The view exactly fills the window under a short artifact, so the Ask bar
   * sits at its foot with nothing to scroll: the artifact's column is at
   * least the window's height below where it starts, less what sits under
   * it, measured, never guessed, as the window changes.
   */
  useLayoutEffect(() => {
    const el = main.current;
    if (!el) return;
    const fit = (): void => {
      // What sits under the column to the page's end: each holder's padding and margin below it.
      let below = 0;
      for (let at: HTMLElement | null = el; at && at !== document.documentElement; at = at.parentElement) {
        const css = getComputedStyle(at);
        below += (parseFloat(css.marginBottom) || 0) + (at === el ? 0 : (parseFloat(css.paddingBottom) || 0) + (parseFloat(css.borderBottomWidth) || 0));
      }
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.minHeight = `${Math.max(0, Math.floor(window.innerHeight - top - below))}px`;
      // A deck's slide is as tall as the view leaves it: what it must leave is that, the Ask bar and the gap over it (styles.css, --artifact-foot).
      const bar = el.querySelector<HTMLElement>(":scope > .ask-bar");
      const under = bar ? bar.getBoundingClientRect().height + (parseFloat(getComputedStyle(el).rowGap) || 0) : 0;
      el.style.setProperty("--artifact-foot", `${Math.ceil(below + under)}px`);
    };
    fit();
    window.addEventListener("resize", fit);
    // The Ask bar grows with a part picked, a longer request or a reply: measured again as it does, so the slide gives it the room.
    const bar = el.querySelector<HTMLElement>(":scope > .ask-bar");
    const watch = bar && typeof ResizeObserver === "function" ? new ResizeObserver(fit) : undefined;
    if (bar) watch?.observe(bar);
    return () => {
      window.removeEventListener("resize", fit);
      watch?.disconnect();
    };
  }, [page, preview, notesOpen, edit?.editing, record?.id]);
  /*
   * With a part picked, what the owner types goes to the Ask bar, wherever
   * the focus was left (a deck's arrows in the page bar): a printable key
   * outside a field moves the focus to the bar, which takes the key; Enter
   * on a button does the button's own job unless a request is being typed.
   */
  useEffect(() => {
    if (!picked) return;
    const key = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      // Never from a field, a dialog, a menu, a list or any popover over the page.
      if (!t || t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='dialog'], [role='alertdialog'], [aria-modal='true'], [role='menu'], [role='listbox'], .kos-pop, .kos-menu") || e.metaKey || e.ctrlKey || e.altKey) return;
      // Space on a button or another control presses it.
      if (e.key === " " && t.closest("button, a[href], [role='button'], [role='tab'], [role='checkbox'], [role='switch'], [role='menuitem'], summary")) return;
      if (e.key.length === 1 || (e.key === "Enter" && asker.current?.hasDraft())) {
        if (e.key === "Enter") e.preventDefault();
        asker.current?.focus();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [picked]);
  // Escape anywhere on the dashboard stops selecting, as in the frame.
  useEffect(() => {
    if (!picking) return;
    const key = (e: KeyboardEvent): void => {
      // A dialog over the page takes its own Escape.
      if (e.key === "Escape" && !document.querySelector('[aria-modal="true"]')) setPicking(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [picking]);
  // How many comments are open, for the page bar before the panel opens; read again as they change.
  useEffect(() => {
    // An answer that is no list counts as none; a failed read leaves the count as it was.
    const count = (): void =>
      void api
        .notes(id)
        .then((all) => setNoteCount(Array.isArray(all) ? all.filter((n) => n.resolvedAt === undefined).length : 0))
        .catch(() => undefined);
    count();
    return socket.watch("artifacts", {}, (m) => {
      const event = m as { type?: string; id?: string };
      if (event.type === "notes" && event.id === id) count();
    });
  }, [id]);

  if (missing && !record) {
    return (
      <div className="artifact-view">
        <PageBar title="Not found" crumbs={[{ label: "Artifacts", href: "#/artifacts" }]} />
        <NotFound what="artifact" name={id} back={{ label: `Back to ${backTo}`, onClick: onBack }} />
      </div>
    );
  }

  return (
    <div className="artifact-view">
      {record ? (
        <ArtifactHead
          ref={head}
          record={record}
          ownerMark={record.blob ? <Face seed={record.blob} size={16} /> : record.projectSlug ? <ProjectMark slug={record.projectSlug} name={owner} colour={projects.find((p) => p.slug === record.projectSlug)?.colour} /> : undefined}
          ownerName={owner}
          kind={older ? WIDGET_PAGE_TAG : KIND_WORD[record.artifactKind]}
          {...((showBack ?? sender() !== undefined) ? { back: { label: `Back to ${backTo}`, onBack: leave, leave: then } } : {})}
          {...(!older ? { onRename: (title: string) => then(() => ops.rename(record, title)) } : {})}
          {...(whose && onOpenOwner && !record.blobRemoved ? { onOpenOwner: () => then(() => onOpenOwner(whose)) } : {})}
          history={history}
          onHistory={() => setHistory(true)}
          {...(!older && !trashed ? { onNotes: () => setNotesOpen((v) => !v) } : {})}
          notes={notesOpen}
          noteCount={noteCount}
          manage={manage}
          {...(record.artifactKind === "deck" && !older ? { onPresent: () => frame.current?.present() } : {})}
          {...(record.artifactKind === "deck" && page && deck && !deck.reading && !preview && !trashed ? { onPresentNotes: () => presentNotes(record.id, deck) } : {})}
          {...(edit ? { edit } : {})}
          onEdit={(action, trusted) => frame.current?.edit(action, trusted)}
          {...(deck ? { deck } : {})}
          onDeck={(action) => frame.current?.deck(action)}
        />
      ) : (
        <PageBar title="Artifact" crumbs={[{ label: "Artifacts", href: "#/artifacts" }]} className="artifact-view-head is-loading" />
      )}
      {record && trashed && <TrashNotice record={record} ops={ops} />}
      {copy && (
        <div className="ops-alert artifact-preview" role="status">
          <span>Made a copy: “{copy.title}”.</span>
          <span className="artifact-preview-acts">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setCopy(undefined)}>
              Dismiss
            </button>
            <a className="btn btn--sm" href={hrefFor({ name: "artifacts", id: copy.id })} onClick={() => setCopy(undefined)}>
              Open the copy
            </a>
          </span>
        </div>
      )}
      {older && record && (
        <div className="ops-alert artifact-older" role="status">
          <span>{WIDGET_PAGE_WORDS}</span>
          {record.projectSlug && (
            <button type="button" className="btn btn--sm" onClick={convert}>
              Convert with KOS
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      )}
      {preview && record && (
        <div className="ops-alert artifact-preview" role="status">
          <span>
            Looking at version {preview.version.version}, from {timeWords(preview.version.at)}. Nothing here is saved.
          </span>
          <span className="artifact-preview-acts">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load().catch(failed)}>
              Back to current
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => void restore(preview.version.version).catch(failed)}
            >
              Restore this version
            </button>
          </span>
        </div>
      )}
      {record && preview && <ArtifactPage key={`v${preview.version.version}`} ref={frame} record={record} page={preview.page} locked onDeck={setDeck} cover={head} />}
      {record && page && !preview && trashed && <ArtifactPage key="trashed" ref={frame} record={record} page={page} locked onDeck={setDeck} cover={head} />}
      {record && page && !preview && !trashed && (
        <div className={`artifact-view-body${notesOpen ? " has-notes" : ""}`}>
          <div className="artifact-view-main" ref={main}>
            <ArtifactPage
              ref={frame}
              record={record}
              page={page}
              onSaved={saved}
              onReload={() => void load().catch(failed)}
              onEdit={setEdit}
              onDeck={setDeck}
              cover={head}
              picking={picking && !edit?.editing}
              onPick={pick}
              onPickOff={() => setPicking(false)}
              onHeard={(event) => asker.current?.heard(event) ?? false}
            />
            {!record.blobRemoved && !edit?.editing && (
              <ArtifactAsk
                ref={asker}
                record={record}
                chatName={whose ? `${owner}'s chat` : "KOS"}
                chatId={chatIdOf(whose) ?? "primary"}
                picking={picking}
                onPicking={setPicking}
                {...(picked ? { picked } : {})}
                onClear={clearPick}
                onOpenChat={() => onOpenChat(whose)}
                onView={(from, parts) => showPlace(from?.anchor, from?.place, parts)}
                onReload={() => void load().catch(failed)}
              />
            )}
          </div>
          <AnimatePresence>
            {notesOpen && (
              <Leaves>
                <ArtifactNotes
                  id={record.id}
                  kind={record.artifactKind}
                  {...(picked ? { picked } : {})}
                  onShow={(anchor, place) => showPlace(anchor, place, [], true)}
                  onSent={(chat) => asker.current?.expect(chat)}
                  onAnswered={() => asker.current?.answered()}
                  onOpenChat={() => onOpenChat(whose)}
                  onCount={setNoteCount}
                  onClose={() => setNotesOpen(false)}
                />
              </Leaves>
            )}
          </AnimatePresence>
        </div>
      )}
      {presenter && record && page && record.id === presenter.id && (
        <DeckPresenter
          key={presenter.session}
          record={record}
          page={page}
          session={presenter.session}
          audience={presenter.audience}
          start={presenter.start}
          count={presenter.count}
          onStale={() => void load().catch(failed)}
          onEnd={(index) => {
            setPresenter(undefined);
            frame.current?.go(index);
            // Back on the menu it was opened from, once the dashboard is not inert.
            requestAnimationFrame(() => head.current?.querySelector<HTMLElement>(".page-bar-more")?.focus());
          }}
        />
      )}
      {!record && !error && (
        <div className="artifact-view-loading" aria-busy="true" aria-label="Loading the artifact">
          <Skeleton height="60vh" radius="var(--r-md)" />
        </div>
      )}
      {ops.dialogs}
      {record && (
        <Drawer open={history} title="History" subtitle={record.title} onClose={() => setHistory(false)}>
          <VersionList
            record={record}
            {...(preview ? { previewing: preview.version.version } : {})}
            onRolledBack={() => load().then(() => setHistory(false))}
            onRestore={(version) =>
              restore(version)
                .then(() => setHistory(false))
                .catch(failed)
            }
            {...(!older
              ? {
                  onPreview: (version: PageVersion) =>
                    then(() =>
                      api
                        .pageVersion(record.id, version.version)
                        .then((got) => {
                          setPreview({ version, page: got });
                          setHistory(false);
                        })
                        .catch(failed),
                    ),
                }
              : {})}
          />
        </Drawer>
      )}
    </div>
  );
}
