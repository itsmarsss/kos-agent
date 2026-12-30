import { useEffect, useRef, useState, type ReactElement } from "react";
import type { HomeLayout, HomePanel, PanelKind } from "@kos/shared";

import { AnimatePresence, m } from "motion/react";
import { Unconfirmed, ChartLoading, ease, EmptyState, IconButton, NavIcon, PageBar, RowsLoading, Skeleton, useSheetMode, Waiting } from "@kos/kit";

import { api, type FailingJob, type HomeData } from "./api.js";
import { HomeStrip } from "./calendar/HomeStrip.js";
import { HomeGrid } from "./HomeGrid.js";
import { Panel, panelQuiet } from "./HomePanels.js";
import { peek, useResource } from "./resource.js";

/** The Overview's read, as the dashboard keeps it between visits. */
const HOME_KEY = "home";

/** The panels a first visit waits on, before the owner's own arrangement is known: the ones a new workspace starts with. */
const WAITING_PANELS: readonly Pick<HomePanel, "kind" | "span">[] = [
  { kind: "approvals", span: "full" },
  { kind: "failures", span: "half" },
  { kind: "pulse", span: "half" },
  { kind: "spend", span: "half" },
  { kind: "chats", span: "half" },
];
const CHARTS: ReadonlySet<PanelKind> = new Set(["pulse", "spend"]);

/**
 * Where the Overview's panels will be while they are read: each in its own
 * cell of the grid, a head and rows or a chart, so the page keeps its shape
 * (cards at a desk, flush on a phone) when they land.
 */
function HomeLoading({ panels = WAITING_PANELS }: { panels?: readonly Pick<HomePanel, "kind" | "span">[] | undefined }): ReactElement {
  return (
    <div className="home-grid home-grid--loading" role="status" aria-label="Loading">
      {panels.map((p, i) => (
        <section key={i} className={`home-cell home-cell--${p.span}`} aria-hidden="true">
          <div className="panel">
            <header className="panel-head">
              <div className="group-head">
                <Skeleton width="7rem" height="0.75em" />
              </div>
            </header>
            {CHARTS.has(p.kind) ? <ChartLoading height={112} /> : <RowsLoading rows={3} bare />}
          </div>
        </section>
      ))}
    </div>
  );
}

/**
 * The first thing you see, arranged by you.
 *
 * Home used to be a project grid, which duplicated the Projects page and
 * answered a question nobody arrives with. What you actually want on opening
 * KOS is what needs a decision, what is running, and what broke while you were
 * away, and which of those matters most depends on how you use it. So it is a
 * layout rather than a page: panels you drag into place and pull to size.
 *
 * Stored as owner settings rather than as a project page, because it is
 * configuration rather than content, and because the widgets a project page
 * offers are all backed by a SQL query against that project's tables. What
 * belongs here lives in the app, not in any project.
 */

const CATALOGUE: { kind: PanelKind; label: string }[] = [
  { kind: "approvals", label: "Inbox" },
  { kind: "pulse", label: "Last 24 hours" },
  { kind: "standing", label: "Blobs" },
  { kind: "agents", label: "Builds" },
  { kind: "failures", label: "What broke" },
  { kind: "map", label: "Map" },
  { kind: "activity", label: "Activity" },
  { kind: "projects", label: "Projects" },
  { kind: "chats", label: "Chats" },
  { kind: "schedule", label: "Schedule" },
  { kind: "spend", label: "Spend" },
  { kind: "memory", label: "Memory" },
  { kind: "modules", label: "Modules" },
  { kind: "note", label: "Note" },
];

/** The Failed panel, asked about whether or not the owner keeps one. */
const FAILED: HomePanel = { id: "failures", kind: "failures", span: "half" };

/** The panels as arranged, with each one of `all` that was not drawn back behind the one it followed. */
export function withUndrawn(all: readonly HomePanel[], arranged: readonly HomePanel[]): HomePanel[] {
  const out = [...arranged];
  all.forEach((panel, i) => {
    if (out.some((p) => p.id === panel.id)) return;
    out.splice(out.findIndex((p) => p.id === all[i - 1]?.id) + 1, 0, panel);
  });
  return out;
}

export function HomePage({
  onOpenChat,
  onGo,
  onDecide,
  deciding,
  onDismissFailure,
  onOpenFailure,
  onFixFailure,
}: {
  onOpenChat: (id: string) => void;
  onGo: (to: "inbox" | "blobs" | "builds" | "history" | "projects" | "crons" | "chats" | "settings" | "memory" | "usage", section?: string) => void;
  onDecide: (id: number, approved: boolean, remember?: boolean, code?: string, keyed?: boolean) => void;
  deciding: ReadonlySet<number>;
  onDismissFailure: (key: string) => void;
  onOpenFailure: (key: string) => void;
  onFixFailure: (failure: FailingJob) => void;
}): ReactElement {
  // Kept between visits: the Overview opens on what it last showed and reads again on the dashboard's beat.
  const home = useResource<HomeData>(HOME_KEY, api.home, { live: true });
  const data = home.data ?? null;
  const [layout, setLayout] = useState<HomeLayout | null>(() => peek<HomeData>(HOME_KEY)?.layout ?? null);
  /** As it is when a drag ends, not as it was when it began. */
  const layoutNow = useRef(layout);
  layoutNow.current = layout;
  const [editing, setEditing] = useState(false);
  const phone = useSheetMode();
  const [saveError, setSaveError] = useState<string | null>(null);
  /**
   * Arrangements in flight: a panel being carried, and saves not yet
   * answered. While either is true a read keeps its hands off the layout,
   * or a refresh would put the panel back where it was picked up from.
   */
  const dragging = useRef(false);
  const saving = useRef(0);
  const editingNow = useRef(editing);
  editingNow.current = editing;
  useEffect(() => {
    if (!data) return;
    const hold = editingNow.current || dragging.current || saving.current > 0;
    setLayout((current) => (hold && current ? current : data.layout));
  }, [data]);
  const readError = home.error === undefined ? null : home.error instanceof Error ? home.error.message : String(home.error);
  // A read that failed behind kept panels is said by the panels' own line with Retry (Unconfirmed), not twice.
  const error = saveError ?? (home.stale ? null : readError);

  const save = (next: HomeLayout): void => {
    setLayout(next);
    saving.current += 1;
    void api
      .saveHome(next)
      .catch((err: unknown) =>
        setSaveError(err instanceof Error ? err.message : String(err)),
      )
      .finally(() => {
        saving.current -= 1;
      });
  };

  const arrange = (carried: HomePanel[], commit: boolean): void => {
    dragging.current = !commit;
    // Done pressed, or the window narrowed, while one is carried: the grid then holds only the panels a phone draws.
    const panels = withUndrawn(layoutNow.current?.panels ?? [], carried);
    if (commit) save({ panels });
    else setLayout({ panels });
  };

  const update = (id: string, change: Partial<HomePanel>): void => {
    if (!layout) return;
    save({
      panels: layout.panels.map((p) => (p.id === id ? { ...p, ...change } : p)),
    });
  };

  const remove = (id: string): void => {
    if (!layout) return;
    save({ panels: layout.panels.filter((p) => p.id !== id) });
  };

  const add = (kind: PanelKind): void => {
    if (!layout) return;
    // Ids stay unique across repeated adds of the same kind, so two notes can
    // coexist and the editor can still tell them apart.
    const id = `${kind}-${Date.now().toString(36)}`;
    save({
      panels: [
        ...layout.panels,
        {
          id,
          kind,
          // The wide ones are wide because they are rows or a diagram; a
          // chart or a short list reads better beside another.
          span: kind === "map" || kind === "approvals" || kind === "projects" ? "full" : "half",
          ...(kind === "note" ? { text: "" } : {}),
        },
      ],
    });
  };

  if (!layout || !data) {
    return (
      <div className="home">
        {/* The page's head at once, and its panels' places while they are read, not a line of text. */}
        <PageBar title="Overview" />
        <Waiting failed={readError !== null} onRetry={home.reload}>
          <HomeLoading panels={layout?.panels} />
        </Waiting>
      </div>
    );
  }

  const unread = home.error !== undefined;
  // A phone's one column has only what says something; Arrange has them all.
  const drawn = phone && !editing ? layout.panels.filter((p) => !panelQuiet(p, data, unread)) : layout.panels;
  const used = new Set(layout.panels.map((p) => p.kind));

  return (
    <div className="home">
      <PageBar
        title="Overview"
        actions={
          phone && !editing ? (
            <IconButton label="Arrange" onClick={() => setEditing(true)}>
              <NavIcon name="home" />
            </IconButton>
          ) : <button
            type="button"
            className={`btn ${editing ? "btn--primary" : ""}`}
            onClick={() => setEditing((v) => !v)}
          >
            {editing ? "Done" : "Arrange"}
          </button>
        }
      />

      {error && (
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      )}

      <HomeStrip />

      {drawn.length === 0 && (
        <EmptyState
          title={layout.panels.length > 0 && panelQuiet(FAILED, data, unread) ? "All quiet" : "Nothing here"}
          action={
            <button type="button" className="btn btn--sm" onClick={() => setEditing(true)}>
              Arrange
            </button>
          }
        />
      )}

      {/* Drawn from what was kept, the panels wait for KOS's answer before anything on them decides. */}
      <Unconfirmed when={home.stale} failed={home.error !== undefined} onRetry={home.reload}>
        <HomeGrid
          panels={drawn}
          still={phone}
          editing={editing}
          onChange={arrange}
          onRemove={remove}
          render={(panel) => (
            <Panel
              panel={panel}
              data={data}
              unread={unread}
              editing={editing}
              onChange={(change) => update(panel.id, change)}
              onOpenChat={onOpenChat}
              onGo={onGo}
              onDecide={onDecide}
              deciding={deciding}
              onDismissFailure={onDismissFailure}
              onOpenFailure={onOpenFailure}
              onFixFailure={onFixFailure}
            />
          )}
        />
      </Unconfirmed>

      <AnimatePresence>
      {editing && (
        <m.div
          className="home-add"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          transition={ease}
        >
          <span className="label home-add-label">Add a panel</span>
          <div className="home-add-list">
            {CATALOGUE.map((c) => (
              <button
                key={c.kind}
                type="button"
                className="home-add-item"
                // Only note repeats: two identical activity lists is a mistake
                // rather than a layout.
                disabled={c.kind !== "note" && used.has(c.kind)}
                onClick={() => add(c.kind)}
              >
                <span className="home-add-name">{c.label}</span>
              </button>
            ))}
          </div>
        </m.div>
      )}
      </AnimatePresence>
    </div>
  );
}
