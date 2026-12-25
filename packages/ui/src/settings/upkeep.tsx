import { Explain, SettingRow, SettingsCard, Switch, toast } from "@kos/kit";
import { momentWords, SYSTEM_SCHEDULE_ABOUT } from "@kos/shared";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { api, type CallerInfo, type CronJob } from "../api.js";
import { capWords } from "../blobstate.js";
import { ConfirmButton } from "../kit.js";
import { scheduleWords } from "../schedule.js";
import { jobTitle, lastRunWords } from "../schedulewords.js";

/**
 * Memory's own upkeep and the other apps that share it: settings of
 * memory's, so they sit with the rest of them rather than on the Memory
 * page. What each does is as it was there.
 */

/** Memory's own schedules, in the order they do their work. */
const JOBS = ["kos.memory", "kos.dream", "kos.observe"] as const;

/** What a run said back, at most a few lines of it: the run's own record keeps the whole. */
const SAID_MOST = 400;

/** How much is unread, in words: a few hundred characters said as such, thousands rounded. */
export function charsWords(n: number): string {
  return n < 1000 ? `${n.toLocaleString("en")} characters` : `about ${Math.round(n / 1000).toLocaleString("en")}k characters`;
}

/** The three schedules that keep memory: each on or off, and Run now, with what the run said. */
export function UpkeepCard(): ReactElement {
  const [crons, setCrons] = useState<CronJob[] | null>(null);
  const [unread, setUnread] = useState<{ count: number; chars: number } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [said, setSaid] = useState<Record<number, string>>({});
  const load = useCallback(() => {
    void api.crons().then(setCrons, () => setCrons([]));
    void api.memoryExtractStatus().then(
      (s) => setUnread(s.pending),
      () => setUnread(null),
    );
  }, []);
  useEffect(load, [load]);
  const run = (job: CronJob): void => {
    setBusy(job.id);
    void api
      .runCron(job.id)
      .then(
        (r) => {
          const out = r as { outcome?: { result?: { finalText?: string } }; error?: string };
          setSaid((s) => ({ ...s, [job.id]: out.outcome?.result?.finalText ?? out.error ?? "Ran." }));
        },
        (err: unknown) => setSaid((s) => ({ ...s, [job.id]: err instanceof Error ? err.message : String(err) })),
      )
      .finally(() => {
        setBusy(null);
        load();
      });
  };
  const setOn = (job: CronJob, on: boolean): void => {
    void api.setCronEnabled(job.id, on).then(load, (err: unknown) => {
      toast.error(err);
      load();
    });
  };
  const jobs = JOBS.map((name) => crons?.find((c) => c.name === name)).filter((j): j is CronJob => j !== undefined);
  return (
    <SettingsCard
      title="Upkeep"
      sub={<Explain>KOS keeps its memory itself, on these schedules. Switch them on or off, or run one now.</Explain>}
      {...(unread ? { note: `Unread by memory: ${unread.count.toLocaleString("en")} messages, ${charsWords(unread.chars)}. Behaviour can also start Memory: Read whenever enough is unread.` } : {})}
    >
      {crons !== null && jobs.length === 0 && <SettingRow label="Not set up" description="Memory's schedules are not on this host." />}
      {jobs.map((job) => (
        <SettingRow
          key={job.name}
          label={jobTitle(job.name)}
          field={jobTitle(job.name)}
          description={SYSTEM_SCHEDULE_ABOUT[job.name as (typeof JOBS)[number]]}
          more={`${job.enabled ? scheduleWords(job.schedule) : "Off"} · ${job.task === "cheap" ? "the cheap model" : "the model for thinking"} · ${job.lastRunAt ? `last run ${lastRunWords(job.lastRunAt)}` : "never run"}`}
          {...(said[job.id] ? { below: <p className="setting-said">{capWords(said[job.id]!, SAID_MOST)}</p> } : {})}
        >
          <button type="button" className="btn btn--sm" disabled={busy === job.id} onClick={() => run(job)}>
            {busy === job.id ? "Running…" : "Run now"}
          </button>
          <Switch label={`${jobTitle(job.name)} on`} on={job.enabled} onChange={(on) => setOn(job, on)} />
        </SettingRow>
      ))}
    </SettingsCard>
  );
}

/**
 * Another program with its own key and a corner of memory of its own. It
 * sees what KOS knows about the owner only under the tags allowed, adds to
 * it only if allowed, and never sees a project or another app. Its key is
 * shown once.
 */
export function OtherAppsCard(): ReactElement {
  const [callers, setCallers] = useState<CallerInfo[]>([]);
  const [draft, setDraft] = useState({ name: "", tags: "", writeGlobal: false });
  const [issued, setIssued] = useState<{ name: string; token: string } | null>(null);
  const load = useCallback(() => {
    void api.callers().then(
      (r) => setCallers(r.callers),
      () => setCallers([]),
    );
  }, []);
  useEffect(load, [load]);
  const create = (): void => {
    const tags = draft.tags.split(",").map((t) => t.trim()).filter(Boolean);
    void api.createCaller(draft.name.trim(), tags, draft.writeGlobal).then(
      (r) => {
        setIssued({ name: r.caller.name, token: r.token });
        setDraft({ name: "", tags: "", writeGlobal: false });
        load();
      },
      (err: unknown) => toast.error(err),
    );
  };
  const revoke = (c: CallerInfo): void => {
    void api.revokeCaller(c.id).then(
      () => {
        toast.success(`Revoked ${c.name}'s key`);
        // A key shown once for an app now revoked is no key at all: its box goes too.
        setIssued((was) => (was?.name === c.name ? null : was));
        load();
      },
      (err: unknown) => toast.error(err),
    );
  };
  return (
    <SettingsCard title="Other apps" sub="Another program with its own key and a corner of memory of its own. It sees what KOS knows about you only under the tags you allow, adds to it only if you say so, and never sees a project or another app.">
      {issued && (
        <SettingRow label={`Key for ${issued.name}`} description="Copy it now; it is not stored and cannot be shown again." below={<code className="setting-key">{issued.token}</code>} />
      )}
      {callers.map((c) => (
        <SettingRow
          key={c.id}
          label={c.name}
          description={`Sees ${c.readTags.length ? c.readTags.join(", ") : "nothing of yours"}${c.writeGlobal ? " · may add to what KOS knows" : ""}${c.lastSeenAt ? ` · last seen ${momentWords(c.lastSeenAt)}` : " · never used"}`}
          {...(c.oddTags?.length ? { below: <p className="setting-warn">Its grant names {c.oddTags.join(", ")}, which no claim can carry now. It still reads by {c.oddTags.length === 1 ? "it" : "them"}; make it again to grant tags a claim can carry.</p> } : {})}
        >
          <ConfirmButton label="Revoke" confirmLabel="Revoke its key" text={`Revoke ${c.name}'s key? It can no longer read or add to memory; a new key means making it again.`} onConfirm={() => revoke(c)} />
        </SettingRow>
      ))}
      <SettingRow
        label="Add an app"
        wide
        description={`${callers.length === 0 ? "No other apps yet. " : ""}Its name, the tags it may see (* for all), and whether it may add to what KOS knows; then give its key to the other program.`}
        below={
          <div className="setting-new-app">
            <input className="kos-input" aria-label="Its name" placeholder="Its name, such as resume-ops" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <input className="kos-input" aria-label="Tags it may see" placeholder="Tags it may see: career, resume" value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} />
            <label className="set-toggle">
              <Switch label="May add to what KOS knows" on={draft.writeGlobal} onChange={(on) => setDraft({ ...draft, writeGlobal: on })} />
              <span>May add to what KOS knows</span>
            </label>
            <button type="button" className="btn btn--primary" disabled={!draft.name.trim()} onClick={create}>
              Create
            </button>
          </div>
        }
      />
    </SettingsCard>
  );
}
