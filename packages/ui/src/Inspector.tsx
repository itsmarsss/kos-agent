import { useEffect, useState } from "react";
import { decidedWords, errorWords, formatDuration, momentWords, slugWords, STATE_WORDS, stateOfRun, stepLine, summarizeAction } from "@kos/shared";
import { Card, SheetFoot, StatusPill, When } from "@kos/kit";

import { api, type AuditRecord, type CronJob, type RunRecord } from "./api.js";
import { Drawer } from "./Drawer.js";
import { runKind } from "./runview.js";
import { runChat } from "./runchat.js";
import { scheduleWords } from "./schedule.js";
import { jobTitle } from "./schedulewords.js";

export type InspectTarget =
  | { kind: "tool"; data: AuditRecord }
  | { kind: "run"; data: RunRecord };

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

/**
 * Where a step was made, by the chat it ran in. A schedule's step runs under
 * the owner's id, so "asked by you" was wrong for every one of them.
 */
export function madeIn(conversationId: string | null | undefined): string {
  if (!conversationId) return "—";
  if (conversationId.startsWith("cron:")) return "A schedule's run";
  if (conversationId.startsWith("agent:")) return `${slugWords(conversationId.slice(6))}, a blob`;
  return "A chat";
}

/** A run's raw error, only when it says more than the sentence over it. */
/** Who let a call run, and where: the ask's place ("Approved on Discord, 2:11 PM, #742"), a rule, Auto or Whole screen. */
export function allowedWords(t: Pick<AuditRecord, "decidedVia" | "approvalId" | "createdAt">): string {
  if (t.decidedVia === "whole-screen") return "By Whole screen";
  const words = decidedWords({ status: "approved", decidedVia: t.decidedVia ?? null, decidedAt: t.createdAt, requestedAt: t.createdAt });
  return t.approvalId ? `${words}, #${t.approvalId}` : words;
}

/** Why a step is held, as a line of its own. */
const sentence = (hold: string): string => hold.charAt(0).toUpperCase() + hold.slice(1);

function rawSaysMore(raw: string, said: string): boolean {
  return raw.trim().replace(/\.$/, "").toLowerCase() !== said.replace(/\.$/, "").toLowerCase();
}

export function Inspector(props: {
  target: InspectTarget | null;
  onClose: () => void;
  /** Put KOS on this failure, in its own chat. */
  onFix?: (detail: {
    label: string;
    error: string;
    what: string;
    ref?: string;
  }) => void;
  /** So a run can name the job it belongs to rather than its id. */
  crons?: CronJob[];
  /** The chats there are, so a run offers the one it was written into while it is there. */
  chats?: ReadonlySet<string>;
  /** Open the chat a run was written into: a schedule's thread, or a turn's own chat. */
  onOpenChat?: (conversationId: string) => void;
  /** The workspace's folder, so a missing file is named from the workspace down. */
  workspace?: string;
}): React.ReactElement | null {
  const { target, onClose } = props;
  const [call, setCall] = useState<AuditRecord | null>(null);
  /*
   * The full call, fetched because the list no longer carries it.
   *
   * A tool result is the bulk of the activity response and the list never
   * shows one, so it is left out there and read here, where it is the thing
   * the drawer was opened for.
   */
  const openCallId = target?.kind === "tool" ? target.data.id : null;
  useEffect(() => {
    if (openCallId === null) {
      setCall(null);
      return;
    }
    let cancelled = false;
    void api
      .call(openCallId)
      .then((c) => {
        if (!cancelled) setCall(c);
      })
      .catch(() => {
        // The row the list already had is still on screen; only the result
        // stays as it came.
        if (!cancelled) setCall(null);
      });
    return () => {
      cancelled = true;
    };
  }, [openCallId]);

  if (!target) return <Drawer open={false} title="" onClose={onClose}>{null}</Drawer>;

  let title = "";
  let subtitle = "";
  let body: React.ReactNode = null;
  let actions: React.ReactNode = null;

  switch (target.kind) {
    case "tool": {
      const t = call && call.id === target.data.id ? call : target.data;
      const line = stepLine(t.tool, t.args);
      const asked = (t.skipped ?? []).filter((s) => !s.unjudged);
      title = line.title;
      subtitle = `Step · ${t.isError ? "Failed" : "Done"}`;
      // What happened, in words, then when; the tool, its arguments and the
      // raw result are the machinery, there for the curious under Details.
      body = (
        <>
          <p className={`insp-lead${t.isError ? " insp-lead--bad" : ""}`}>{t.isError ? errorWords(t.result, { root: props.workspace }) : (line.detail ?? summarizeAction(t.tool, t.args))}</p>
          {!t.isError && <Block label="What it returned" text={t.result || (call ? "Nothing" : "…")} />}
          <Facts rows={[["When", momentWords(t.createdAt)], ...(t.riskTier === "risky" || t.decidedVia ? [["Allowed", allowedWords(t)] as [string, string]] : [])]} />
          {asked.length > 0 && (
            <Section title="Would have asked">
              <ul className="insp-rows">
                {asked.map((s) => (
                  <li key={`${s.step}-${s.hold}`}>
                    <span>{sentence(s.hold)}</span>
                    <span className="insp-meta">Step {s.step}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Details>
            <Facts
              rows={[
                ["Tool", t.tool],
                ["Checked as", t.riskTier ?? "—"],
                ["Made in", madeIn(t.conversationId)],
              ]}
            />
            {t.isError && <Block label="What it said" text={t.result || "—"} />}
            <Block label="What it was given" text={prettyJson(t.args)} />
          </Details>
        </>
      );
      actions =
        t.isError && props.onFix ? (
          <button
            type="button"
            className="btn btn--primary"
            title="Opens a chat where KOS looks into this and tries to fix it"
            onClick={() => {
              props.onFix?.({
                label: t.tool,
                error: t.result || "the tool reported an error",
                what: "tool call",
                ref: `tool call #${t.id}`,
              });
              onClose();
            }}
          >
            Fix in a chat
          </button>
        ) : null;
      break;
    }
    case "run": {
      const r = target.data;
      const job = props.crons?.find((c) => String(c.id) === r.ref);
      title = job ? jobTitle(job.name) : `${runKind(r.kind)} run`;
      subtitle = `${runKind(r.kind)} · ${STATE_WORDS[stateOfRun(r.status)].word}`;
      // The error first, because on a failed run it is the only reason the
      // drawer was opened. It used to be last, under four rows of timing.
      body = (
        <>
          {r.error && <p className="insp-lead insp-lead--bad">{errorWords(r.error)}</p>}
          <div className="insp-cols">
            <div className="insp-main">
              {r.error ? (
                rawSaysMore(r.error, errorWords(r.error)) && (
                  <Details>
                    <pre className="insp-pre">{r.error}</pre>
                  </Details>
                )
              ) : (
                <p className="ops-muted">This run finished without an error.</p>
              )}
              {job && (
                <Section title="The schedule">
                  <ul className="insp-rows">
                    <li>
                      <span>{scheduleWords(job.schedule)}</span>
                      <span className="insp-meta">{job.type === "self_prompt" ? "Asks KOS" : "Runs its steps"}</span>
                      <StatusPill state={job.enabled ? "on" : "off"} />
                    </li>
                    {(job.actions ?? []).map((a, i) => {
                      const step = stepLine(a.tool, a.args);
                      return (
                        <li key={i}>
                          <span>{step.title}</span>
                          {step.detail && <span className="insp-meta">{step.detail}</span>}
                        </li>
                      );
                    })}
                  </ul>
                </Section>
              )}
            </div>
            <aside className="insp-side">
              <Section title="Run">
                <dl className="insp-about">
                  <div>
                    <dt>Status</dt>
                    <dd>
                      <StatusPill state={stateOfRun(r.status)} />
                    </dd>
                  </div>
                  <div>
                    <dt>Started</dt>
                    <dd>{r.startedAt ? <When at={r.startedAt} /> : "—"}</dd>
                  </div>
                  <div>
                    <dt>Took</dt>
                    <dd>{r.durationMs != null ? formatDuration(r.durationMs) : "—"}</dd>
                  </div>
                </dl>
              </Section>
            </aside>
          </div>
        </>
      );
      const chat = props.onOpenChat ? runChat(r, props.crons ?? [], props.chats ?? new Set()) : undefined;
      const fix =
        stateOfRun(r.status) === "failed" && props.onFix ? (
          <button
            type="button"
            className="btn btn--primary"
            title="Opens a chat where KOS looks into this and tries to fix it"
            onClick={() => {
              props.onFix?.({
                label: job?.name ?? `${r.kind} run`,
                error: r.error ?? "the run reported an error",
                what: r.kind === "cron" ? "scheduled job" : "run",
                ...(r.ref ? { ref: `${r.kind} #${r.ref}` } : {}),
              });
              onClose();
            }}
          >
            Fix in a chat
          </button>
        ) : null;
      // What the run said, step by step, is in the chat it was written into.
      actions =
        chat || fix ? (
          <>
            {chat && (
              <button type="button" className="btn" onClick={() => props.onOpenChat?.(chat)}>
                Open its chat
              </button>
            )}
            {fix}
          </>
        ) : null;
      break;
    }
  }

  // The one drawer every sheet is (`Drawer`): its head, its focus, Escape, and the foot when there is something to press.
  return (
    <Drawer
      open
      wide
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      {...(actions ? { footer: <SheetFoot primary={actions} /> } : {})}
    >
      <div className="insp-body">
        {body}
      </div>
    </Drawer>
  );
}

/** Metadata as pairs: compact, and clearly not the point of the page. */
function Facts({ rows }: { rows: [string, string][] }): React.ReactElement {
  return (
    <dl className="insp-facts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A labelled group. One heading style everywhere, rather than nine. */
function Section(props: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <Card title={props.title} className="insp-section">
      {props.children}
    </Card>
  );
}

/** The machinery behind what the drawer says: folded, for the curious. */
function Details({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <details className="settings-more insp-details">
      <summary>Details</summary>
      {children}
    </details>
  );
}

function Block(props: { label: string; text: string }): React.ReactElement {
  return (
    <div className="insp-field">
      <div className="insp-label">{props.label}</div>
      <pre className="insp-pre">{props.text}</pre>
    </div>
  );
}
