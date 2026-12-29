import type { ReactElement } from "react";
import { ClockIcon, DetailPane, EditIcon, Facts, IconButton, NavIcon, PaneSection, Row, RowGroup, StatusChip, usePaneMode, When } from "@kos/kit";
import { kindWord, STATE_WORDS, stepLine } from "@kos/shared";

import type { CronJob, Project, ProjectDetail } from "./api.js";
import { ConfirmButton } from "./kit.js";
import { markLetter, markStyle } from "./ProjectMark.js";
import { jobChip, rowsWords, tableWords, type Attention } from "./projectstate.js";
import { hrefFor } from "./routes.js";
import { scheduleWords } from "./schedule.js";
import { jobTitle } from "./schedulewords.js";
import { Select } from "./Select.js";
import { goTo } from "./navhistory.js";

/**
 * A project's details, as the Projects list opens them: the kit's pane.
 * What it is and where it stands, then what it holds (tables, schedules,
 * sites, skills, its schema's history, what was last done in it), Open and
 * Edit, and Delete at its foot.
 */

/** The statuses a project may be set to, in the order they are lived through. */
export const PROJECT_STATUSES = ["born", "active", "dormant", "done", "archived"] as const;

/** What a delete takes and what it leaves, said beside the button that asks. */
export const deleteWords = (name: string): string => `Delete ${name}? Its tables, artifacts and files go for good. Its chats are kept, archived.`;

export interface ProjectPaneProps {
  project: Project;
  /** Read when the pane opens; nothing until it has been. */
  detail: ProjectDetail | null;
  /** Every job as the page holds them now; the pane lists the project's own. */
  crons: readonly CronJob[];
  /** The jobs failing now, by id. */
  failing: ReadonlyMap<number, string>;
  attention: Attention | null;
  busy: boolean;
  onClose: () => void;
  onEdit: () => void;
  onStatus: (status: string) => void;
  /** Absent for KOS's own project, which is not the owner's to delete. */
  onDelete?: () => void;
  onEditCron: (job: CronJob) => void;
}

export function ProjectPane({ project: p, detail, crons, failing, attention, busy, onClose, onEdit, onStatus, onDelete, onEditCron }: ProjectPaneProps): ReactElement {
  const own = p.type !== "system";
  const phone = usePaneMode() === "page";
  const tables = detail?.tables ?? [];
  const pages = (detail?.pages ?? []).filter((a) => a.trashedAt === undefined);
  const jobs = crons.filter((c) => c.projectSlug === p.slug);
  const sites = detail?.sites ?? [];
  const skills = detail?.skills ?? [];
  const facts = [
    {
      label: "Status",
      value: own ? (
        <Select className="project-status" label="Status" value={p.status} disabled={busy} options={PROJECT_STATUSES.map((s) => ({ value: s, label: STATE_WORDS[s].word }))} onChange={onStatus} />
      ) : (
        (STATE_WORDS[p.status as (typeof PROJECT_STATUSES)[number]]?.word ?? p.status)
      ),
    },
    { label: "Kind", value: kindWord(p.type) },
    ...(detail
      ? [
          {
            label: "Folder",
            value: (
              <a className="link ops-mono" href={hrefFor({ name: "files", path: detail.folder })}>
                {detail.folder}
              </a>
            ),
          },
        ]
      : []),
    ...(p.createdAt ? [{ label: "Created", value: <When at={p.createdAt} /> }] : []),
    { label: "Last touched", value: <When at={p.lastTouchedAt} /> },
  ];
  return (
    <DetailPane
      title={p.name}
      mark={
        <span className="hero-mark hero-mark--sm hero-mark--letter" aria-hidden="true" style={markStyle(p.slug, p.colour)}>
          {markLetter(p.name)}
        </span>
      }
      sub={p.module ? `${kindWord(p.type)} · from ${p.module}` : kindWord(p.type)}
      pill={attention && <StatusChip tone={attention.tone} word={attention.word} quiet />}
      {...(attention ? { status: attention } : {})}
      desc={p.description}
      backLabel="Projects"
      onClose={onClose}
      {...(own
        ? {
            // As the page on a phone its bar's menu holds Edit: no second control under the bar's own.
            ...(phone
              ? {}
              : {
                  headActs: (
                    <IconButton tone="bare" label={`Edit ${p.name}`} disabled={busy} onClick={onEdit}>
                      <EditIcon size={14} title="" />
                    </IconButton>
                  ),
                }),
            menu: [{ label: "Edit", act: onEdit }],
          }
        : {})}
      primary={
        <a className="btn btn--primary" href={hrefFor({ name: "project", slug: p.slug })}>
          Open
        </a>
      }
      {...(onDelete
        ? {
            danger: (
              <>
                <span>Its tables, artifacts and files go for good.</span>
                <ConfirmButton label="Delete" confirmLabel="Delete for good" text={deleteWords(p.name)} disabled={busy} onConfirm={onDelete} />
              </>
            ),
          }
        : {})}
    >
      {attention?.why && (
        <PaneSection label="Now">
          <p className="project-card-why project-pane-why">{attention.why}</p>
        </PaneSection>
      )}
      <PaneSection>
        <Facts facts={facts} />
      </PaneSection>
      {tables.length > 0 && (
        <PaneSection label="Tables">
          <RowGroup bare label="Tables">
            {tables.map((t) => (
              <Row key={t.name} id={t.name} size="compact" lead={<NavIcon name="sheet" />} tone="muted" title={<span title={t.name}>{tableWords(t.name, p.slug)}</span>} time={`${rowsWords(t.rows)} · ${t.columns} cols`} />
            ))}
          </RowGroup>
        </PaneSection>
      )}
      {pages.length > 0 && (
        <PaneSection label="Artifacts">
          <RowGroup bare label="Artifacts">
            {pages.map((a) => (
              <Row
                key={a.id}
                id={`artifact:${a.id}`}
                size="compact"
                lead={<NavIcon name={a.artifactKind} />}
                tone="muted"
                title={a.title}
                time={<When at={a.updatedAt} />}
                onOpen={() => {
                  goTo(hrefFor({ name: "artifacts", id: a.id }));
                }}
              />
            ))}
          </RowGroup>
        </PaneSection>
      )}
      {jobs.length > 0 && (
        <PaneSection label="Schedules">
          <RowGroup bare label="Schedules">
            {jobs.map((c) => (
              <Row key={c.id} id={String(c.id)} size="compact" lead={<ClockIcon size={14} />} tone="muted" title={<span title={scheduleWords(c.schedule)}>{jobTitle(c.name)}</span>} status={jobChip(c, failing) && <StatusChip tone={jobChip(c, failing)!.tone} word={jobChip(c, failing)!.word} quiet />} time={c.enabled && c.nextRunAt && !jobChip(c, failing) ? <When at={c.nextRunAt} /> : undefined} onOpen={() => onEditCron(c)} />
            ))}
          </RowGroup>
        </PaneSection>
      )}
      {sites.length > 0 && (
        <PaneSection label="Sites">
          <Facts
            facts={sites.map((site) => ({
              label: site.name,
              value:
                detail?.sitesBase && site.hasIndex ? (
                  <a className="link" href={`${detail.sitesBase}/${encodeURIComponent(site.project)}/${encodeURIComponent(site.name)}/`} target="_blank" rel="noreferrer noopener">
                    Live
                  </a>
                ) : (
                  "Not live yet"
                ),
            }))}
          />
        </PaneSection>
      )}
      {skills.length > 0 && (
        <PaneSection label="Skills">
          <Facts
            facts={skills.map((sk) => ({
              label: sk.name,
              value: (
                <a className="link" href={hrefFor({ name: "files", path: sk.file })} title={sk.description}>
                  {[sk.kind === "script" ? "Script" : "Prompt", sk.kind === "script" && !sk.promoted && "not promoted", !sk.enabled && "off"].filter(Boolean).join(" · ")}
                </a>
              ),
            }))}
          />
        </PaneSection>
      )}
      {detail && detail.migrations.length > 0 && (
        <PaneSection label="Schema">
          <Facts facts={detail.migrations.map((mig) => ({ label: `v${mig.version}`, value: mig.op }))} />
        </PaneSection>
      )}
      {detail && detail.activity.length > 0 && (
        <PaneSection label="Recent">
          <RowGroup bare label="Recent steps">
            {detail.activity.slice(0, 6).map((a) => {
              const line = stepLine(a.tool, a.args);
              return <Row key={a.id} id={String(a.id)} size="compact" title={line.title} status={a.isError && <StatusChip tone="failed" quiet />} time={<When at={a.createdAt} />} />;
            })}
          </RowGroup>
        </PaneSection>
      )}
    </DetailPane>
  );
}
