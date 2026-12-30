import type { ReactElement, ReactNode } from "react";
import type { HomePanel } from "@kos/shared";
import { errorWords, momentWords, SERIES_TOKENS, STATE_WORDS, stateOfRun, stepLine, timeWords } from "@kos/shared";
import { CloseIcon, ease, EmptyState, Face, GroupHead, heldItems, IconButton, moodOf, RefChip, rise, Row, RowGroup, StatusDot, useHeldMenu, useSheetMode, useUnconfirmed, When } from "@kos/kit";
import { AnimatePresence, m } from "motion/react";

import { titleOf } from "./AgentEditor.js";
import type { AgentInfo, FailingJob, HomeData, ModelSpend, ModuleInfo, RunRecord } from "./api.js";
import { dayLabel, hourLabel, padHours } from "./chartdata.js";
import { runKind } from "./runview.js";
import { Bars, DayLine, ProjectMap, Share, Ticks, type SeriesSlot, type Slice, type Tick } from "./charts.js";
import { PendingAsk } from "./PendingAsk.js";
import { goTo } from "./navhistory.js";
import { hrefFor } from "./routes.js";
import { ActivityDot, buildDot, fixLabel } from "./StatusDot.js";
import { jobTitle } from "./schedulewords.js";
import { scheduleWords } from "./schedule.js";

/**
 * The panels a home page can be built from.
 *
 * Each answers one question, and each says plainly when the answer is nothing.
 * An empty panel that renders as blank space reads as broken; one that says
 * "nothing is running" reads as an answer, and that difference is most of what
 * makes a dashboard trustworthy.
 */

type Go = (to: "inbox" | "blobs" | "builds" | "history" | "projects" | "crons" | "chats" | "settings" | "memory" | "usage", section?: string) => void;

/** A blob's state in a word or two, for the side of its row. */
export function agentSide(a: AgentInfo): string {
  const t = a.thread;
  if (t?.activity === "working") return "working";
  if (t?.activity === "needs-you") return "needs you";
  if (t?.activity === "error") return "failed";
  if (a.job && !a.job.enabled) return "off";
  if (a.job?.nextRunAt) return `next ${momentWords(a.job.nextRunAt)}`;
  if (t?.lastSaid) return timeWords(t.updatedAt);
  return "on request";
}

function Head({
  title,
  count,
  onMore,
}: {
  title: string;
  count?: number;
  onMore?: () => void;
}): ReactElement {
  return (
    <header className="panel-head">
      <GroupHead
        title={title}
        {...(count !== undefined && count > 0 ? { count } : {})}
        action={
          onMore && (
            <button type="button" className="link panel-more" aria-label={`All of ${title}`} onClick={onMore}>
              All
            </button>
          )
        }
      />
    </header>
  );
}

function fmt(n: number): string {
  return n < 1000 ? String(n) : n < 1_000_000 ? `${(n / 1000).toFixed(1)}k` : `${(n / 1_000_000).toFixed(2)}M`;
}

/**
 * What reads memory now, in one line that never contradicts the counts
 * beside it: a background read that keeps failing is said, not "reading".
 */
export function memoryNote(mem: HomeData["memory"], on: string[], latest: number | null): string {
  const failing = mem.lastRead?.failed === true;
  if (on.length > 0) return `${on.join(", ")} on${latest ? `, last ran ${timeWords(latest)}` : ", never ran"}.`;
  if (!mem.extraction) return mem.unread > 0 ? "Its schedules are off, and nothing reads what was said." : "Its schedules are off.";
  if (failing) return "Its schedules are off. The background read failed last time, so those messages stay unread; see Runs.";
  return "Its schedules are off.";
}

/** One run as a tick: its colour is its outcome, its title the rest, in the words Runs uses. */
export function runTick(r: RunRecord): Tick {
  const state = stateOfRun(r.status, r.error);
  const { word, tone } = STATE_WORDS[state];
  const how = r.error && state !== "unchanged" ? `${word}: ${errorWords(r.error)}` : word;
  return { tone, title: `${runKind(r.kind)} · ${how} · ${timeWords(r.startedAt)}` };
}

/** The report series in order (design.ts SERIES_TOKENS), Other's neutral last. */
const SHARE_SERIES: SeriesSlot[] = [...SERIES_TOKENS.map((_, i) => (i + 1) as SeriesSlot), "other"];

/** The models by share of tokens, the long tail folded into "other". */
function modelShares(models: ModelSpend[]): Slice[] {
  const sorted = [...models].sort((a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens));
  const top = sorted.slice(0, SHARE_SERIES.length - (sorted.length > SHARE_SERIES.length ? 1 : 0));
  const rest = sorted.slice(top.length).reduce((n, m) => n + m.inputTokens + m.outputTokens, 0);
  return [
    ...top.map((m, i) => ({ label: m.model, value: m.inputTokens + m.outputTokens, series: SHARE_SERIES[i]! })),
    ...(rest > 0 ? [{ label: "other", value: rest, series: "other" as const }] : []),
  ];
}

/** A line of a panel's list: what it is, what it is about in a quieter tone, and at its end when or how it stands. */
interface PanelLine {
  id: string;
  title: string;
  about?: ReactNode;
  /** Its state's dot, or its blob's face. */
  mark?: ReactElement;
  /** A face on a phone's row, at a face's size there. */
  face?: ReactElement;
  side: ReactNode;
  href?: string;
  open?: () => void;
  failed?: boolean;
}

/** A panel's list: small lines in a desk's card, the kit's rows on a phone, where a finger presses them. */
function PanelLines({ label, lines, phone }: { label: string; lines: readonly PanelLine[]; phone: boolean }): ReactElement {
  if (phone)
    return (
      <RowGroup label={label}>
        {lines.map((l) => (
          <Row
            key={l.id}
            id={l.id}
            size="one"
            title={
              <span className={`list-row-title-text${l.failed ? " panel-line-failed" : ""}`}>
                {!l.face && l.mark}
                {l.title}
                {l.about && <span className="panel-row-project"> {l.about}</span>}
              </span>
            }
            {...(l.face ? { lead: l.face, bareLead: true } : {})}
            time={l.side}
            {...(l.href !== undefined ? { href: l.href, onOpen: () => goTo(l.href!) } : l.open ? { onOpen: l.open } : {})}
          />
        ))}
      </RowGroup>
    );
  return (
    <ul className="panel-list">
      {lines.map((l) => {
        const words = (
          <>
            {l.mark}
            <span className="panel-row-main">
              {l.title}
              {l.about && <span className="panel-row-project"> {l.about}</span>}
            </span>
            <span className="panel-row-side">{l.side}</span>
          </>
        );
        return (
          <li key={l.id}>
            {l.href !== undefined ? (
              <a className="panel-row panel-row--agent" href={l.href}>
                {words}
              </a>
            ) : l.open ? (
              <button type="button" className="panel-row" onClick={l.open}>
                {words}
              </button>
            ) : (
              <span className={`panel-row${l.failed ? " is-error" : ""}`}>{words}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Whether a panel has nothing to say now: a phone's Overview, one column,
 * leaves it out until it has (a desk's grid keeps its card, and Arrange
 * keeps it everywhere). What failed is never left out while anything did, or
 * while it is not known (`unread`: the last read failed).
 */
export function panelQuiet(panel: HomePanel, data: HomeData, unread: boolean): boolean {
  switch (panel.kind) {
    case "approvals":
      return data.approvals.length === 0 && data.memory.decisions === 0;
    case "agents":
      return !data.agents.some((b) => b.status === "running" || b.status === "waiting");
    case "standing":
      return (data.standing ?? []).length === 0;
    case "failures":
      return !unread && data.health.failing.length === 0 && data.health.recent.errors === 0 && !padHours(data.pulse, 24).some((h) => h.errors > 0);
    case "pulse":
      return !padHours(data.pulse, 24).some((h) => h.calls > 0);
    case "activity":
      return data.activity.length === 0;
    case "projects":
      return !data.projects.some((p) => p.status === "active");
    case "chats":
      return data.chats.length === 0;
    case "schedule":
      return !data.crons.some((c) => c.enabled);
    case "spend":
      return data.spend.models.length === 0;
    case "modules":
      return data.modules.modules.length === 0;
    case "note":
      return !panel.text;
    // A desk's picture: a phone draws none (styles.css).
    case "map":
      return true;
    default:
      return false;
  }
}

/** How many asks a phone's Overview draws whole before "N more". */
const PHONE_ASKS = 2;

export function Panel({
  panel,
  data,
  unread = false,
  editing,
  onChange,
  onOpenChat,
  onGo,
  onDecide,
  deciding,
  onDismissFailure,
  onOpenFailure,
  onFixFailure,
}: {
  panel: HomePanel;
  data: HomeData;
  /** The last read failed: what is drawn is from before it. */
  unread?: boolean;
  editing: boolean;
  onChange: (change: Partial<HomePanel>) => void;
  onOpenChat: (id: string) => void;
  onGo: Go;
  onDecide: (id: number, approved: boolean, remember?: boolean, code?: string, keyed?: boolean) => void;
  deciding: ReadonlySet<number>;
  /** Stop reporting a failure the owner has dealt with. */
  onDismissFailure: (key: string) => void;
  /** Open whatever a failure belongs to. */
  onOpenFailure: (key: string) => void;
  /** Put KOS on a failure, in its own chat. */
  onFixFailure: (failure: FailingJob) => void;
}): ReactElement {
  const limit = panel.limit ?? 8;
  const title = panel.title;
  // A phone's Overview shows two asks whole, then says how many more wait: five cards were four screens before anything else.
  const phone = useSheetMode();

  switch (panel.kind) {
    case "approvals": {
      const rows = data.approvals;
      const decisions = data.memory.decisions;
      return (
        <div className="panel panel--attention">
          <Head title={title ?? "Inbox"} count={rows.length + decisions} onMore={() => onGo("inbox")} />
          {decisions > 0 && (
            /* Memory's open questions count as waiting on you too; they are
               answered on the Memory page, where the claims are. */
            <button type="button" className="panel-row panel-approval-memory" onClick={() => onGo("memory")}>
              <span className="panel-row-main">
                {decisions === 1 ? "A memory decision" : `${decisions} memory decisions`}: what to keep, what to promote
              </span>
              <span className="panel-row-side">Decide →</span>
            </button>
          )}
          {rows.length === 0 ? (
            decisions === 0 && <EmptyState variant="inline">Nothing is waiting on you.</EmptyState>
          ) : (
            <ul className="panel-list ask-list">
              <AnimatePresence mode="popLayout" initial={false}>
              {rows.slice(0, phone ? Math.min(limit, PHONE_ASKS) : limit).map((a) => (
                <m.li key={a.id} layout="position" variants={rise} initial="hidden" animate="show" exit="exit" transition={ease} className="panel-approval">
                  {/* Decided here rather than somewhere else: this panel
                      exists because something is waiting, and sending the
                      owner elsewhere to answer defeats it. */}
                  <PendingAsk ask={a} deciding={deciding} onDecide={onDecide} />
                </m.li>
              ))}
              </AnimatePresence>
            </ul>
          )}
          {phone && rows.length > PHONE_ASKS && (
            <button type="button" className="panel-row panel-approval-more" onClick={() => onGo("inbox")}>
              <span className="panel-row-main">{rows.length - PHONE_ASKS} more</span>
              <span className="panel-row-side">Inbox →</span>
            </button>
          )}
        </div>
      );
    }

    case "agents": {
      const live = data.agents.filter(
        (b) => b.status === "running" || b.status === "waiting",
      );
      return (
        <div className="panel">
          <Head
            title={title ?? "Builds"}
            count={live.length}
            onMore={() => onGo("builds")}
          />
          {data.agents.length === 0 ? (
            <EmptyState variant="inline">No builds have run.</EmptyState>
          ) : live.length === 0 ? (
            <EmptyState variant="inline">Nothing running now.</EmptyState>
          ) : (
            <PanelLines
              label={title ?? "Builds"}
              phone={phone}
              lines={live.slice(0, limit).map((b) => ({
                id: String(b.id),
                title: b.dir,
                mark: <StatusDot state={buildDot(b.status)} label={b.status} />,
                side: b.quietFor ? "quiet" : b.status === "waiting" ? "waiting on you" : "working",
                open: () => onGo("builds"),
              }))}
            />
          )}
        </div>
      );
    }

    case "standing": {
      const rows = data.standing ?? [];
      const busy = rows.filter((a) => a.thread?.activity === "working" || a.thread?.activity === "needs-you");
      return (
        <div className={`panel${busy.some((a) => a.thread?.activity === "needs-you") ? " panel--attention" : ""}`}>
          <Head title={title ?? "Blobs"} count={busy.length} onMore={() => onGo("blobs")} />
          {rows.length === 0 ? (
            <EmptyState variant="inline">No blobs yet.</EmptyState>
          ) : (
            <PanelLines
              label={title ?? "Blobs"}
              phone={phone}
              lines={rows.slice(0, limit).map((a) => {
                const face = (size: number): ReactElement => <Face seed={a.name} look={a.face ?? {}} size={size} mood={moodOf(a.thread?.activity, { paused: Boolean(a.job && !a.job.enabled) })} />;
                // A phone's row is its name's: what it does is on its own page.
                return { id: a.name, title: titleOf(a.name), ...(phone ? { face: face(28) } : { mark: face(18), about: a.description }), side: agentSide(a), href: hrefFor({ name: "blobs", blob: a.name }) };
              })}
            />
          )}
        </div>
      );
    }

    case "failures": {
      // What is broken now, rather than the last ten error rows ever recorded.
      // A job that failed once on Tuesday and has worked since is not a
      // problem, and listing it alongside one that has been failing all week
      // makes the real one harder to find.
      const report = data.health;
      const rows = report.failing.slice(0, limit);
      // The steps Runs lists as failed, over the day the Last 24 hours panel counts, so the two panels and Runs agree.
      const day = padHours(data.pulse, 24);
      const steps = day.reduce((n, h) => n + h.calls, 0);
      const stepsFailed = day.reduce((n, h) => n + h.errors, 0);
      return (
        <div className={`panel ${rows.length ? "panel--bad" : ""}`}>
          <Head
            title={title ?? "Failed"}
            count={report.failing.length}
            onMore={() => onGo("history")}
          />
          {rows.length === 0 ? (
            <EmptyState variant="inline">
              {/* The page says it could not load; the card only does not say all is well. */}
              {phone && unread
                ? "Not known"
                : report.recent.total === 0 && steps === 0
                ? "Nothing has run yet."
                : stepsFailed > 0 || report.recent.errors > 0
                  ? "Nothing failing now."
                  : "Everything is working."}
            </EmptyState>
          ) : (
            <FailureRows label={title ?? "Failed"} rows={rows} onOpenFailure={onOpenFailure} onFixFailure={onFixFailure} onDismissFailure={onDismissFailure} onOpenChat={onOpenChat} />
          )}
          {data.runs.length > 0 && (
            /* The last runs in order, oldest on the left, so a bad patch
               reads as a bad patch and a lone red tick as a lone one. */
            <Ticks items={[...data.runs].reverse().map(runTick)} />
          )}
          {/* Only when something failed: with none, the ticks and "Everything is working" say it, and a count of none is a footnote. */}
          {(report.recent.errors > 0 || stepsFailed > 0) && (
            // Labelled, because the count in the header is what is broken
            // right now and these are over time: each figure says what it
            // counts (runs, steps), in the words Runs uses, and no more.
            <p className="panel-foot panel-foot--chart">
              {[report.recent.total > 0 ? `${report.recent.errors} of last ${report.recent.total} runs failed` : null, steps > 0 ? `${stepsFailed} of ${steps} steps, 24h` : null].filter(Boolean).join(" · ")}
              {" · "}
              <button type="button" className="link" onClick={() => onGo("history")}>
                Runs
              </button>
            </p>
          )}
        </div>
      );
    }

    case "pulse": {
      const hours = padHours(data.pulse, 24);
      const calls = hours.reduce((n, h) => n + h.calls, 0);
      const errors = hours.reduce((n, h) => n + h.errors, 0);
      return (
        <div className="panel">
          <Head title={title ?? "Last 24 hours"} onMore={() => onGo("history")} />
          {calls === 0 ? (
            <EmptyState variant="inline">Nothing ran in the last day.</EmptyState>
          ) : (
            <>
              <Bars
                labelEvery={6}
                bars={hours.map((h) => ({
                  label: hourLabel(h.hour),
                  title: `${hourLabel(h.hour)}: ${h.calls} ${h.calls === 1 ? "step" : "steps"}${h.errors ? `, ${h.errors} failed` : ""}`,
                  parts: [
                    { value: h.calls - h.errors, tone: "accent" },
                    { value: h.errors, tone: "danger" },
                  ],
                }))}
              />
              <p className="panel-foot panel-foot--chart">
                {calls} {calls === 1 ? "step" : "steps"}
                {errors ? `, ${errors} failed` : ", none failed"}
              </p>
            </>
          )}
        </div>
      );
    }

    case "map":
      return (
        <div className="panel panel--map">
          <Head title={title ?? "Map"} onMore={() => onGo("projects")} />
          <ProjectMap
            projects={data.projects.filter((p) => p.status === "active")}
            nodes={data.map}
            modules={data.modules.modules}
            onModules={() => onGo("settings", "modules")}
          />
        </div>
      );

    case "activity": {
      const rows = data.activity.slice(0, limit);
      return (
        <div className="panel">
          <Head title={title ?? "Activity"} onMore={() => onGo("history")} />
          {rows.length === 0 ? (
            <EmptyState variant="inline">Nothing yet.</EmptyState>
          ) : (
            <PanelLines
              label={title ?? "Activity"}
              phone={phone}
              lines={rows.map((t) => {
                const line = stepLine(t.tool, t.args);
                return { id: String(t.id), title: line.title, about: line.detail, side: <When at={t.createdAt} />, failed: t.isError };
              })}
            />
          )}
        </div>
      );
    }

    case "projects": {
      const rows = data.projects.filter((p) => p.status === "active");
      return (
        <div className="panel">
          <Head
            title={title ?? "Projects"}
            count={rows.length}
            onMore={() => onGo("projects")}
          />
          {rows.length === 0 ? (
            <EmptyState variant="inline">No active projects.</EmptyState>
          ) : (
            <div className="panel-chips">
              {rows.slice(0, limit).map((p) => (
                <RefChip key={p.slug} kind="project" href={hrefFor({ name: "project", slug: p.slug })}>
                  {p.name}
                </RefChip>
              ))}
            </div>
          )}
        </div>
      );
    }

    case "chats": {
      const rows = data.chats.slice(0, limit);
      return (
        <div className="panel">
          <Head title={title ?? "Chats"} onMore={() => onGo("chats")} />
          {rows.length === 0 ? (
            <EmptyState variant="inline">No conversations yet.</EmptyState>
          ) : (
            <PanelLines
              label={title ?? "Chats"}
              phone={phone}
              lines={rows.map((c) => ({
                id: c.id,
                title: c.title,
                side: (
                  <>
                    <ActivityDot activity={c.activity} error={c.lastError} quiet />
                    {c.activity === "working" ? "working" : c.activity === "needs-you" ? "needs you" : c.activity === "error" ? "failed" : <When at={c.updatedAt} />}
                  </>
                ),
                open: () => onOpenChat(c.id),
              }))}
            />
          )}
        </div>
      );
    }

    case "schedule": {
      const rows = data.crons.filter((c) => c.enabled).slice(0, limit);
      // Soonest first, so the side of each row is its next run.
      const next = new Map<number, number>();
      for (const r of data.upcoming) if (!next.has(r.id)) next.set(r.id, r.at);
      return (
        <div className="panel">
          <Head title={title ?? "Schedule"} onMore={() => onGo("crons")} />
          {rows.length === 0 ? (
            <EmptyState variant="inline">No schedules on.</EmptyState>
          ) : (
            <>
              <DayLine runs={data.upcoming} />
              <PanelLines
                label={title ?? "Schedule"}
                phone={phone}
                lines={rows.map((c) => ({
                  id: String(c.id),
                  title: jobTitle(c.name),
                  about: c.projectSlug && (data.projects.find((p) => p.slug === c.projectSlug)?.name ?? c.projectSlug),
                  side: next.has(c.id) ? <When at={next.get(c.id)!} say="moment" /> : scheduleWords(c.schedule),
                }))}
              />
            </>
          )}
        </div>
      );
    }

    case "spend": {
      const models = data.spend.models;
      const input = models.reduce((n, m) => n + m.inputTokens, 0);
      const output = models.reduce((n, m) => n + m.outputTokens, 0);
      const cost = models.reduce((n, m) => n + (m.cost ?? 0), 0);
      const priced = models.some((m) => m.cost !== undefined);
      // The host's seven days, on the owner's clock: the reader's own clock may be another day.
      const known = new Map(data.spend.byDay.map((d) => [d.day, d]));
      const days = data.spend.dates.map((day) => known.get(day) ?? { day, inputTokens: 0, outputTokens: 0 });
      const unpriced = models.reduce((n, m) => n + m.unpricedCalls, 0);
      return (
        <div className="panel">
          <Head title={title ?? "Spend, last 7 days"} onMore={() => onGo("usage")} />
          {models.length === 0 ? (
            <EmptyState variant="inline">Nothing spent this week.</EmptyState>
          ) : (
            <>
              {/* The figure first: cost is the number this card is opened
                  for, and it used to show tokens with nothing under them. */}
              <div className="panel-stats">
                {priced && (
                  <div>
                    <span className="panel-stat panel-stat--lead">${cost < 0.01 && cost > 0 ? "<0.01" : cost.toFixed(2)}</span>
                    <span className="panel-stat-label">{unpriced ? `${unpriced.toLocaleString()} call${unpriced === 1 ? "" : "s"} unpriced` : "this week"}</span>
                  </div>
                )}
                <div>
                  <span className="panel-stat">{fmt(input)}</span>
                  <span className="panel-stat-label">tokens in</span>
                </div>
                <div>
                  <span className="panel-stat">{fmt(output)}</span>
                  <span className="panel-stat-label">tokens out</span>
                </div>
              </div>
              {/* Under the figures, not a figure among them; Set rates opens Usage's Rates pane. */}
              {!priced && (
                <p className="panel-note hint panel-rates">
                  No rates yet.
                  <button type="button" className="btn btn--sm" onClick={() => onGo("usage", "rates")}>
                    Set rates
                  </button>
                </p>
              )}
              {data.spend.zoneUnknown && <p className="panel-note hint">Days in UTC: set your time zone in Settings.</p>}
              {/* One bar per day of everything sent and received. Input is
                  a hundred times output, so stacking the two drew one. */}
              <Bars
                height={44}
                bars={days.map((d) => ({
                  label: dayLabel(d.day),
                  title: `${d.day}: ${fmt(d.inputTokens)} in, ${fmt(d.outputTokens)} out`,
                  parts: [{ value: d.inputTokens + d.outputTokens, tone: "accent" }],
                }))}
              />
              <Share parts={modelShares(models)} />
            </>
          )}
        </div>
      );
    }

    case "memory": {
      const mem = data.memory;
      const on = mem.jobs.filter((j) => j.enabled);
      const latest = mem.jobs.reduce<number | null>((t, j) => (j.lastRunAt && (!t || j.lastRunAt > t) ? j.lastRunAt : t), null);
      return (
        <div className={`panel${mem.decisions > 0 ? " panel--attention" : ""}`}>
          <Head title={title ?? "Memory"} count={mem.decisions} onMore={() => onGo("memory")} />
          <div className="panel-stats">
            <div>
              <span className="panel-stat">{mem.claims}</span>
              <span className="panel-stat-label">claims</span>
            </div>
            <div>
              <span className="panel-stat">{mem.unread}</span>
              <span className="panel-stat-label">unread</span>
            </div>
            <div>
              <span className="panel-stat">{mem.decisions}</span>
              <span className="panel-stat-label">to decide</span>
            </div>
          </div>
          <p className="panel-note panel-memory-jobs">{memoryNote(mem, on.map((j) => jobTitle(j.name)), latest)}</p>
        </div>
      );
    }

    case "modules": {
      const mods = data.modules.modules;
      const builtinsOn = data.modules.builtins.filter((b) => b.enabled);
      const broken = mods.filter((m) => m.enabled && m.error);
      return (
        <div className={`panel${broken.length ? " panel--bad" : ""}`}>
          <Head title={title ?? "Modules"} count={broken.length} onMore={() => onGo("settings", "modules")} />
          {mods.length === 0 ? (
            <EmptyState variant="inline">{`No workspace modules. Built in: ${builtinsOn.map((b) => b.name).join(", ") || "none"}.`}</EmptyState>
          ) : (
            <PanelLines
              label={title ?? "Modules"}
              phone={phone}
              lines={mods.slice(0, limit).map((mod) => {
                const state = moduleState(mod);
                return { id: mod.name, title: mod.name, mark: <StatusDot state={state.dot} label={state.label} />, side: state.side, failed: Boolean(mod.enabled && mod.error) };
              })}
            />
          )}
        </div>
      );
    }

    case "note":
      return (
        <div className="panel">
          <Head title={title ?? "Note"} />
          {editing ? (
            <textarea
              className="kos-input panel-note-edit"
              rows={4}
              value={panel.text ?? ""}
              placeholder="Anything you want on your home page."
              onChange={(e) => onChange({ text: e.target.value })}
            />
          ) : panel.text ? (
            <p className="panel-note hint">{panel.text}</p>
          ) : (
            <EmptyState variant="inline">Empty note.</EmptyState>
          )}
        </div>
      );

    default:
      return (
        <div className="panel">
          <EmptyState variant="inline">Unknown panel.</EmptyState>
        </div>
      );
  }
}

/**
 * The Failed card's rows, the kit's: the name over the reason opens the
 * job; at the row's end how long, then the one thing to do, on the card's
 * own edge. Dismiss takes the time's place under a pointer, so no empty
 * column is kept for it; a finger has it in the row's menu, by a long
 * press, as a list's rows are chosen.
 */
function FailureRows({
  label,
  rows,
  onOpenFailure,
  onFixFailure,
  onDismissFailure,
  onOpenChat,
}: {
  label: string;
  rows: FailingJob[];
  onOpenFailure: (key: string) => void;
  onFixFailure: (f: FailingJob) => void;
  onDismissFailure: (key: string) => void;
  onOpenChat: (id: string) => void;
}): ReactElement {
  const phone = useSheetMode();
  // Rows kept from an earlier visit wait for KOS's answer before one is dismissed or looked into.
  const unconfirmed = useUnconfirmed();
  const name = (f: FailingJob): string => (f.key.startsWith("cron:") ? jobTitle(f.label) : f.label);
  // A finger's long press: what the row's Fix and its hover's Dismiss do, by the same calls.
  const held = useHeldMenu((key) => {
    const f = rows.find((each) => each.key === key);
    if (!f) return undefined;
    const fixing = f.fixing;
    return {
      label: name(f),
      items: heldItems([{ label: "Open", act: () => onOpenFailure(f.key) }, fixing ? { label: "Open chat", act: () => onOpenChat(fixing.conversationId) } : { label: "Put KOS on it", disabled: unconfirmed, act: () => onFixFailure(f) }], { danger: [{ label: "Dismiss", disabled: unconfirmed, act: () => onDismissFailure(f.key) }] }),
    };
  });
  return (
    <>
      <RowGroup bare={!phone} label={label}>
        {rows.map((f) => (
          <Row
            key={f.key}
            id={f.key}
            size="two"
            title={name(f)}
            meta={[f.error ? errorWords(f.error) : "Failed"]}
            onOpen={onOpenFailure}
            onHold={held.onHold}
            held={held.held === f.key}
            time={
              <>
                {f.streak > 1 ? `${f.streak}x · ` : ""}
                <When at={f.since} />
              </>
            }
            actions={
              /* Without this the only way to clear a failure the owner
                 has already handled is to wait for the job to succeed,
                 which for a nightly job means a red header until
                 tomorrow. */
              <IconButton tone="bare" label="Dismiss" disabled={unconfirmed} aria-busy={unconfirmed || undefined} onClick={() => onDismissFailure(f.key)}>
                <CloseIcon size={12} title="" />
              </IconButton>
            }
            action={
              f.fixing ? (
                /* KOS already has a chat open on this: go there, rather
                   than start a second look at the same thing. */
                <button type="button" className="btn btn--sm btn--onit" title={fixLabel(f.fixing.activity)} onClick={() => onOpenChat(f.fixing!.conversationId)}>
                  <ActivityDot activity={f.fixing.activity} />
                  Open
                </button>
              ) : (
                <button type="button" className="btn btn--sm" title="Open a chat where KOS looks into this" disabled={unconfirmed} aria-busy={unconfirmed || undefined} onClick={() => onFixFailure(f)}>
                  Fix
                </button>
              )
            }
          />
        ))}
      </RowGroup>
      {held.menu}
    </>
  );
}

/** How a module stands: its dot, the dot's word, and the row's. */
function moduleState(mod: ModuleInfo): { dot: "needs-you" | "off" | "error" | "on"; label: string; side: string } {
  if (mod.blueprint) return { dot: "needs-you", label: "blueprint", side: `blueprint · ${mod.blueprint.instances.length} ${mod.blueprint.instances.length === 1 ? "instance" : "instances"}` };
  if (!mod.enabled) return { dot: "off", label: "off", side: "off" };
  if (mod.error) return { dot: "error", label: "failing", side: "not connected" };
  return { dot: mod.connected ? "on" : "needs-you", label: mod.connected ? "connected" : "starting", side: mod.tools ? `${mod.tools.length} tools` : "starting" };
}
