import { useCallback, useEffect, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { hueOfHex } from "@kos/shared";
import { Card, ClockIcon, EmptyState, lookOf, NavIcon, PaneHead, Row, RowGroup, StatusChip, When } from "@kos/kit";

import { api, type CronJob, type ProjectDetail } from "./api.js";
import { panelFrame, usePanelSheet } from "./paneldrawer.js";
import { ProjectExplorer } from "./ProjectExplorer.js";
import { markLetter, markStyle } from "./ProjectMark.js";
import { jobChip, rowsWords, statusChip, tableWords, useFailingJobs } from "./projectstate.js";
import { hrefFor } from "./routes.js";
import { jobTitle } from "./schedulewords.js";

/**
 * The column beside a project's chat: the project's own page, compact. Its
 * sections are that page's, in the same rows: artifacts, schedules, tables,
 * its folder browsed in place, its sites. The work happens in the thread;
 * this is where it lands.
 */

export interface ProjectPanelProps {
  slug: string;
  /** Every job; the panel lists the project's own. */
  crons: readonly CronJob[];
  /** The editor on a job, or on a new one for this project. */
  onEditCron: (job?: CronJob) => void;
  onOpenFile: (path: string) => void;
  /** Something changed that the rest of the dashboard lists too. */
  onChanged: () => void;
  /** Ask KOS about files in the folder, in this chat. */
  onAskAboutFiles?: (paths: string[]) => void;
  /** Slid shut: still mounted so it can slide open, but polling nothing. */
  hidden?: boolean;
  /** Drawn as a drawer over the chat, where the page has no room for its column: a modal while it is. */
  modal?: boolean;
  /** Shuts the drawer: its ×, as a phone has no room beside it for the toggle that opened it. */
  onClose?: () => void;
  /** The project's artifacts (ArtifactRail), which open in place beside it. */
  rail: ReactNode;
}

/** How often the panel re-reads the project, so a page an agent made shows up. */
const POLL_MS = 5000;

export function ProjectPanel({ slug, crons, onEditCron, onOpenFile, onAskAboutFiles, onChanged, hidden = false, modal = false, onClose, rail }: ProjectPanelProps): ReactElement {
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const failing = useFailingJobs();
  const frame = `project-panel${usePanelSheet(modal)}`;

  const load = useCallback(async (): Promise<void> => {
    try {
      setDetail(await api.projectDetail(slug));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [slug]);

  // Another project is another panel; a slid-shut one keeps what it shows,
  // so sliding it open again is the same content coming back, not
  // "Loading…" and then a pop.
  useEffect(() => {
    setDetail(null);
    setError(null);
  }, [slug]);

  useEffect(() => {
    if (hidden) return;
    void load();
    // Nothing is fetched for a tab nobody is looking at.
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") void load();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [load, hidden]);

  if (error) {
    return (
      <aside className={frame} {...panelFrame(hidden, modal)}>
        <p className="ops-alert ops-alert--err" role="alert">
          {error}
        </p>
      </aside>
    );
  }
  if (!detail) {
    return (
      <aside className={frame} {...panelFrame(hidden, modal)}>
        <p className="ops-muted">Loading…</p>
      </aside>
    );
  }

  const { project, tables, sites } = detail;
  const jobs = crons.filter((c) => c.projectSlug === slug);
  const chip = statusChip(project.status);
  const hue = (project.colour ? hueOfHex(project.colour) : null) ?? lookOf(project.slug).hue;

  return (
    <aside className={frame} {...panelFrame(hidden, modal)} aria-label={`${project.name} workspace`} style={{ "--blob-h": String(hue) } as CSSProperties}>
      <PaneHead
        {...(modal && onClose ? { onClose } : {})}
        mark={
          <span className="hero-mark hero-mark--sm hero-mark--letter" aria-hidden="true" style={markStyle(project.slug, project.colour)}>
            {markLetter(project.name)}
          </span>
        }
        title={project.name}
        pill={chip && <StatusChip tone={chip.tone} word={chip.word} quiet />}
        tools={
          <a className="link project-panel-overview" href={hrefFor({ name: "project", slug })}>
            Overview
          </a>
        }
      />

      {rail}

      <Card
        className="project-panel-section"
        title="Schedules"
        count={jobs.length}
        action={
          <button type="button" className="link" onClick={() => onEditCron()}>
            New
          </button>
        }
      >
        {jobs.length === 0 ? (
          <EmptyState variant="inline">None yet</EmptyState>
        ) : (
          <RowGroup bare label="Schedules">
            {jobs.map((c) => (
              <Row
                key={c.id}
                id={String(c.id)}
                size="compact"
                lead={<ClockIcon size={14} />}
                tone="muted"
                title={jobTitle(c.name)}
                status={jobChip(c, failing) && <StatusChip tone={jobChip(c, failing)!.tone} word={jobChip(c, failing)!.word} quiet />}
                time={c.enabled && c.nextRunAt && !jobChip(c, failing) ? <When at={c.nextRunAt} /> : undefined}
                onOpen={() => onEditCron(c)}
              />
            ))}
          </RowGroup>
        )}
      </Card>

      <Card className="project-panel-section" title="Tables" count={tables.length}>
        {tables.length === 0 ? (
          <EmptyState variant="inline">None yet</EmptyState>
        ) : (
          <RowGroup bare label="Tables">
            {tables.map((t) => (
              <Row key={t.name} id={t.name} size="compact" lead={<NavIcon name="sheet" />} tone="muted" title={<span title={t.name}>{tableWords(t.name, project.slug)}</span>} time={<span title={rowsWords(t.rows)}>{t.rows < 0 ? "–" : t.rows.toLocaleString("en-US")}</span>} />
            ))}
          </RowGroup>
        )}
      </Card>

      <ProjectExplorer
        label={project.name}
        root={detail.folder}
        upload={(file, dir) => api.uploadProjectFile(slug, file, dir)}
        onOpenInFiles={onOpenFile}
        {...(onAskAboutFiles ? { onAsk: onAskAboutFiles } : {})}
        onChanged={onChanged}
        paused={hidden}
      />

      {sites.length > 0 && (
        <Card className="project-panel-section" title="Sites" count={sites.length}>
          <RowGroup bare label="Sites">
            {sites.map((site) => (
              <Row
                key={site.path}
                id={site.path}
                size="compact"
                lead={<NavIcon name="browser" />}
                tone="muted"
                title={
                  detail.sitesBase && site.hasIndex ? (
                    <a className="link" href={`${detail.sitesBase}/${encodeURIComponent(site.project)}/${encodeURIComponent(site.name)}/`} target="_blank" rel="noreferrer noopener">
                      {site.name}
                    </a>
                  ) : (
                    site.name
                  )
                }
                status={!site.hasIndex && <StatusChip tone="off" word="Not live" quiet />}
              />
            ))}
          </RowGroup>
        </Card>
      )}
    </aside>
  );
}
