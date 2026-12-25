import { Chips, SettingRow, SettingsCard, Switch, toast } from "@kos/kit";
import { momentWords, SYSTEM_SCHEDULE_ABOUT } from "@kos/shared";
import { useCallback, useEffect, useState, type ReactElement } from "react";

import { api, type AccountView, type CallerGrant, type CallerInfo, type CronJob } from "../api.js";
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
      sub="KOS keeps its memory itself, on these schedules. Switch them on or off, or run one now."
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

type Reach = "memory" | CallerGrant["mode"];
const REACH = [["memory", "Memory only"], ["read", "Read chats and files"], ["act", "Read and run jobs"]] as const;
/** What reading KOS shows an app of the owner's connected accounts: as mcpserver/reads.ts keeps it. */
const READ_SAYS = "Reads every chat, file, artifact and run. Text from a connected account it was not given shows by name only, except in copies KOS cannot trace: what you pasted, a program wrote, or memory kept.";
const NEW_APP = { name: "", tags: "", writeGlobal: false, reach: "memory" as Reach, dailyJobs: "20", dailyUsd: "5", accounts: [] as string[] };

/** A grant in a few words, for its app's row. */
function grantWords(grant: CallerGrant, accounts: AccountView[]): string {
  if (grant.mode === "read") return "reads chats and files";
  const named = grant.accounts.map((id) => accounts.find((a) => a.id === id)?.label ?? id);
  return `reads chats and files, runs jobs · ${grant.dailyJobs} jobs or $${grant.dailyUsd} a day${named.length ? ` · ${named.join(", ")}` : ""}`;
}

/**
 * Another program with its own key and a corner of memory of its own. It
 * sees what KOS knows about the owner only under the tags allowed, adds to
 * it only if allowed, and never sees a project or another app. Given a
 * grant, it may also use KOS over MCP: read it, or read and act within a
 * daily budget. Its key is shown once.
 */
export function OtherAppsCard(): ReactElement {
  const [callers, setCallers] = useState<CallerInfo[]>([]);
  const [accounts, setAccounts] = useState<AccountView[]>([]);
  const [draft, setDraft] = useState(NEW_APP);
  const [issued, setIssued] = useState<{ name: string; token: string } | null>(null);
  const load = useCallback(() => {
    void api.callers().then(
      (r) => setCallers(r.callers),
      () => setCallers([]),
    );
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    void api.connections().then(
      (r) => setAccounts(r.accounts),
      () => setAccounts([]),
    );
  }, []);
  const create = (): void => {
    const tags = draft.tags.split(",").map((t) => t.trim()).filter(Boolean);
    const grant: CallerGrant | null = draft.reach === "memory" ? null : { mode: draft.reach, accounts: draft.reach === "act" ? draft.accounts : [], dailyJobs: Number(draft.dailyJobs), dailyUsd: Number(draft.dailyUsd) };
    void api.createCaller(draft.name.trim(), tags, draft.writeGlobal, grant).then(
      (r) => {
        setIssued({ name: r.caller.name, token: r.token });
        setDraft(NEW_APP);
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
          description={`Sees ${c.readTags.length ? c.readTags.join(", ") : "nothing of yours"}${c.writeGlobal ? " · may add to what KOS knows" : ""}${c.grant ? ` · ${grantWords(c.grant, accounts)}` : ""}${c.lastSeenAt ? ` · last seen ${momentWords(c.lastSeenAt)}` : " · never used"}`}
          {...(c.oddTags?.length ? { below: <p className="setting-warn">Its grant names {c.oddTags.join(", ")}, which no claim can carry now. It still reads by {c.oddTags.length === 1 ? "it" : "them"}; make it again to grant tags a claim can carry.</p> } : {})}
        >
          <ConfirmButton label="Revoke" confirmLabel="Revoke its key" text={c.grant ? `Revoke ${c.name}'s key? Its jobs stop, its schedules pause and its asks lapse.` : `Revoke ${c.name}'s key? It can no longer read or add to memory; a new key means making it again.`} onConfirm={() => revoke(c)} />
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
            <div className="setting-new-app-grant">
              <Chips label="What it may use" small options={REACH} selected={draft.reach} onChoose={(reach) => setDraft({ ...draft, reach })} />
              {draft.reach !== "memory" && <p className="hint">{READ_SAYS}</p>}
              {draft.reach === "act" && (
                <>
                  <label>
                    <input className="kos-input" type="number" min={1} aria-label="Jobs a day" value={draft.dailyJobs} onChange={(e) => setDraft({ ...draft, dailyJobs: e.target.value })} />
                    <span>jobs a day</span>
                  </label>
                  <label>
                    <input className="kos-input" type="number" min={0} step="0.5" aria-label="Dollars a day" value={draft.dailyUsd} onChange={(e) => setDraft({ ...draft, dailyUsd: e.target.value })} />
                    <span>dollars a day</span>
                  </label>
                  {accounts.map((a) => (
                    <label key={a.id} className="set-toggle">
                      <Switch label={`Its jobs may read ${a.label}`} on={draft.accounts.includes(a.id)} onChange={(on) => setDraft({ ...draft, accounts: on ? [...draft.accounts, a.id] : draft.accounts.filter((id) => id !== a.id) })} />
                      <span>{a.label}</span>
                    </label>
                  ))}
                </>
              )}
            </div>
          </div>
        }
      />
    </SettingsCard>
  );
}
