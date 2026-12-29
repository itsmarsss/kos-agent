import { Pill, SettingRowsLoading, SettingsCard, Switch, toast, useInstantSetting, type Tone } from "@kos/kit";
import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from "react";

import { api, type UpdateStatus, type UpdateView } from "../api.js";
import { Select } from "../Select.js";
import { commitCount, commitDay, commitUrl, compareUrl } from "../version.js";
import { Note, Row } from "./rows.js";

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, "0")}:00` }));
const hourWords = (h: number): string => `${String(h).padStart(2, "0")}:00`;

/** A time the updater wrote, said as the footer says a day, with the time. */
function when(ms: number | null): string {
  if (ms === null) return "";
  const at = new Date(ms);
  return `${commitDay(at.toISOString()) ?? ""}, ${at.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}

/**
 * Whether the running commit is newer than what the updater saw at `at`. A
 * branch only moves forward, so a commit made after the updater looked is
 * past the head it saw: updated by hand since, and what it said of that head
 * (held, or waiting) is over. False when the commit's date is not known, or
 * is ahead of the clock and so says nothing.
 */
function newerThan(version: UpdateView["version"], at: number | null | undefined): boolean {
  const made = version?.date ? Date.parse(version.date) : NaN;
  return at != null && made > at && made <= Date.now();
}

/** The update the updater holds for the owner's hand, by its commit; null when there is none, or KOS already runs past it. */
export function heldCommit({ version, status, available }: Pick<UpdateView, "version" | "status" | "available">): string | null {
  if (available && available.held.length > 0 && !newerThan(version, status?.checkedAt)) return available.sha;
  const last = status?.last;
  if (last?.result !== "held" || !last.to || last.to === version?.sha) return null;
  // KOS runs what it ran when this was held (gone back to it, perhaps, after a hand update): still ahead, whatever was seen in between.
  if (last.from && last.from === version?.sha) return last.to;
  if (newerThan(version, last.finished)) return null;
  // Looked again since, and the head on origin is what KOS runs.
  if (status!.available === null && (status!.checkedAt ?? 0) > (last.finished ?? 0)) return null;
  return last.to;
}

/** What the updater is doing, in a pill, while it is doing something. */
function progress(status: UpdateStatus | null, requested: number | null): { tone: Tone; words: string } | null {
  if (status?.state === "building") return { tone: "warn", words: "Building" };
  if (status?.state === "starting") return { tone: "warn", words: "Restarting" };
  if (status?.state === "waiting") return { tone: "warn", words: "Waiting" };
  if (requested !== null || status?.requested) return { tone: "warn", words: "Asked for" };
  return null;
}

const CHECKS = {
  pending: { tone: "warn", words: "Checks running" },
  none: { tone: "warn", words: "No checks yet" },
  unreachable: { tone: "warn", words: "Checks not known" },
  failure: { tone: "danger", words: "Checks failed" },
  "full-failure": { tone: "danger", words: "Last full run failed" },
} as const satisfies Record<string, { tone: Tone; words: string }>;

/** How GitHub's checks stand on a newer commit that did not pass them; null when there is none. */
function waitingChecks(status: UpdateStatus | null, version: UpdateView["version"]): { tone: Tone; words: string } | null {
  const head = status?.available;
  if (!head || head.ci === "success" || head.sha === version?.sha) return null;
  return CHECKS[head.ci];
}

/** The updater looks every hour, and again within minutes of a look that failed: an older one says nothing of now. */
const LOOK_STANDS_MS = 75 * 60_000;

/** Whether the updater's last look saw origin, lately enough for what it saw to stand. */
function seen({ running, status }: Pick<UpdateView, "running" | "status">): boolean {
  return running && !!status?.checkedAt && !status.checkProblem && Date.now() - status.checkedAt < LOOK_STANDS_MS;
}

/** The updater's own words, as a sentence. */
const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1).replace(/\.$/, "")}.`;

/** The last update, in a line. */
function lastWords(status: UpdateStatus): string | null {
  const last = status.last;
  if (!last) return null;
  const to = last.to ? last.to.slice(0, 7) : "";
  const at = when(last.finished);
  switch (last.result) {
    case "updated":
      return `Updated to ${to}, ${at}.`;
    case "built":
      return `Built ${to}, ${at}, not started: ${last.error ?? "KOS was not running"}.`;
    case "failed":
      return `Failed, ${at}: ${last.error ?? "see journalctl -u kos-update"}.`;
    case "refused":
      return `Not updated, ${at}: ${last.error ?? "refused"}.`;
    case "skipped":
      return `Skipped, ${at}: ${last.error ?? "it waited too long"}.`;
    case "held":
      return `Waiting for you, ${at}: ${to} ${last.error ?? "needs a hand update"}.`;
  }
}

/**
 * The commands for an update the updater will not take by itself. The same
 * for every update: they name no commit and no file from the status, which
 * the container writes (and a container that is not KOS's own could serve
 * this page). They resolve the branch's head on the VM, show the whole
 * change and the files that build or run as root, and deploy only after
 * the owner read what Compose would run. `host` is the name the browser
 * reached the dashboard by.
 */
export function handSteps(host: string): string {
  return [
    `ssh <you>@${host}`,
    "g() { sudo git -c core.fsmonitor= -c core.hooksPath=/dev/null -C /srv/kos/src \"$@\"; }",
    'b=$(g symbolic-ref --short HEAD) && g fetch origin "$b"',
    'g log --stat --summary HEAD..origin/"$b"',
    "g diff HEAD origin/\"$b\" -- scripts/vm docker '*Dockerfile*' '*compose*' .dockerignore .github",
    'g merge --ff-only origin/"$b"',
    "# what Compose would run, before anything is deployed:",
    "sudo bash /srv/kos/src/scripts/vm/setup.sh --print-deploy | less",
    "# it asks before it changes anything:",
    "sudo bash /srv/kos/src/scripts/vm/setup.sh --auto-update",
    "kosc up -d",
  ].join("\n");
}

/**
 * The version KOS runs, and on a VM with the updater, updating it
 * (docs/vm.md, Updates): Update now, the nightly hour, what happened last.
 * The dashboard cannot run anything on the VM; it leaves the updater a
 * request (to update, or only to look), and reads back what it says.
 */
export function UpdatesCard({ contained }: { contained: boolean }): ReactElement {
  const [view, setView] = useState<UpdateView | null>(null);
  const read = useCallback(() => {
    void api.update().then(setView, () => undefined);
  }, []);
  // Read again while the tab is open, so an update's progress shows as it goes.
  useEffect(() => {
    read();
    const t = window.setInterval(read, 3000);
    return () => window.clearInterval(t);
  }, [read]);

  const tz = view?.status?.tz ?? "the VM's time zone";
  const enabled = useInstantSetting<boolean>({
    value: view?.config.enabled ?? true,
    save: (on) => api.saveUpdateConfig({ enabled: on }).then((v) => (setView(v), v.config.enabled)),
    words: (on) => (on ? "Nightly update on" : "Nightly update off"),
    note: (on) => (on ? `At ${hourWords(view?.config.hour ?? 4)}, ${tz}.` : "Update now still works."),
  });
  const hour = useInstantSetting<number>({
    value: view?.config.hour ?? 4,
    save: (h) => api.saveUpdateConfig({ hour: h }).then((v) => (setView(v), v.config.hour)),
    words: (h) => `Nightly update at ${hourWords(h)}`,
    note: () => tz,
  });

  // The card's frame and its rows hold its place while it is read, so Restart under it does not move.
  if (!view) {
    return (
      <SettingsCard title={contained ? "Version and updates" : "Version"}>
        <SettingRowsLoading rows={contained ? 2 : 1} fact />
      </SettingsCard>
    );
  }
  const { version, status } = view;
  // Updated by hand since the updater looked: what it saw then says nothing of what waits now.
  const outdated = newerThan(version, status?.checkedAt);
  const available = outdated ? null : view.available;
  const busy = progress(status, view.requested);
  // An update the updater holds for the owner: one that changes Compose, an image, the updater or CI, or a Compose project it refused.
  const heldSha = heldCommit(view);
  // Nothing in it is the owner's to apply: a hold is then the Compose project's, and may be over.
  const takeable = available !== null && available.held.length === 0;
  const checks = outdated ? null : waitingChecks(status, version);
  const ask = (request: Promise<UpdateView>, said: string, description?: string): void => {
    void request.then(
      (v) => {
        setView(v);
        toast.success(said, description ? { description } : {});
      },
      (err: unknown) => toast.error(err),
    );
  };
  const changes = version && available ? compareUrl(version, version.sha, available.sha) : null;
  const versionUrl = version ? commitUrl(version, version.sha) : null;
  const day = commitDay(version?.date ?? null);
  const lastLine = status ? lastWords(status) : null;

  let note: ReactNode = null;
  if (busy && status?.detail) note = <Note>{`${sentence(status.detail)}${status.state === "building" ? " KOS restarts when it is built." : ""}`}</Note>;
  else if (view.installed && !view.running) note = <Note>{`The updater has not checked in since ${when(status?.tick ?? null)}. On the VM: sudo systemctl status kos-update.timer`}</Note>;
  else if (status?.checkProblem) note = <Note>{sentence(`Not checked: ${status.checkProblem}`)}</Note>;
  else if (status?.problem) note = <Note>{sentence(status.problem)}</Note>;

  return (
    <SettingsCard title={contained || view.installed ? "Version and updates" : "Version"} {...(note ? { note } : {})}>
      <Row
        label="Version"
        description={version ? [day, version.branch ? `on ${version.branch}` : null].filter(Boolean).join(", ") || undefined : "Not known: built without its commit."}
      >
        {version &&
          (versionUrl ? (
            <a className="setting-value setting-value--mono" href={versionUrl} target="_blank" rel="noreferrer" title="Opens the commit on GitHub">
              {version.short}
            </a>
          ) : (
            <span className="setting-value setting-value--mono">{version.short}</span>
          ))}
      </Row>
      {view.installed ? (
        <>
          <Row
            label="Updates"
            wide={takeable}
            pills={
              busy ? (
                <Pill tone={busy.tone}>{busy.words}</Pill>
              ) : heldSha ? (
                <Pill tone="warn">Needs a hand update</Pill>
              ) : available ? (
                <Pill tone="accent">{`Update available: ${commitCount(available.count)}`}</Pill>
              ) : outdated ? (
                <Pill>Updated since the check</Pill>
              ) : checks ? (
                <Pill tone={checks.tone}>{checks.words}</Pill>
              ) : seen(view) ? (
                <Pill tone="ok">Up to date</Pill>
              ) : (
                <Pill>Not known</Pill>
              )
            }
            {...(heldSha
              ? {
                  below: (
                    <div className="update-hand">
                      <p>Read the change on the VM first, not here.</p>
                      <pre className="update-hand-steps">{handSteps(window.location.hostname)}</pre>
                    </div>
                  ),
                }
              : {})}
            description={
              <>
                {status?.checkedAt ? `Checked ${when(status.checkedAt)}.` : "Not checked yet."}{" "}
                {changes && (
                  <a className="link" href={changes} target="_blank" rel="noreferrer">
                    What changed
                  </a>
                )}
              </>
            }
          >
            <button
              type="button"
              className="btn btn--sm"
              disabled={view.requested !== null || status?.state === "building" || status?.state === "starting"}
              onClick={() => ask(api.checkUpdate(), "Check asked for")}
            >
              Check now
            </button>
            {takeable && (
              <button type="button" className={`btn btn--sm${heldSha ? "" : " btn--primary"}`} disabled={busy !== null} onClick={() => ask(api.updateNow(), "Update asked for", "KOS restarts once no chat is running.")}>
                Update now
              </button>
            )}
          </Row>
          <Row
            label="Update every night"
            description="Each update restarts KOS, which locks the vault."
          >
            <Switch label="Update every night" on={enabled.value} onChange={enabled.set} />
          </Row>
          <Row label="Nightly hour" description={tz} about="Tries for one hour, then waits for the next night.">
            <Select label="Nightly hour" value={String(hour.value)} options={HOURS} disabled={!enabled.value} onChange={(h) => hour.set(Number(h))} />
          </Row>
          {lastLine && <Row label="Last update" description={lastLine} />}
        </>
      ) : (
        contained && <Row label="Updates" description="By hand. For nightly updates, run scripts/vm/setup.sh --auto-update on the VM." />
      )}
    </SettingsCard>
  );
}
