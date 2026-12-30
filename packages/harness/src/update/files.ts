import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { few, type KosNotice, notice, type NoticeFact, places } from "../ops/notice.js";
import type { KosVersion } from "./version.js";

/**
 * KOS's side of the VM's updater (docs/vm.md, Updates; scripts/vm/update.sh).
 *
 * The updater runs as root on the host, where the container cannot reach:
 * it has no Docker socket. They meet in a folder of KOS's home, which the
 * host reads and writes as KOS's own uid:
 *
 * - `requests/request.json`, written here: "update now" or "check now". One
 *   fixed shape, no field that names a repository, branch, commit or
 *   command; the host checks it, removes it, and does what its nightly
 *   update, or its hourly look, would do, sooner. A folder of its own, which
 *   the host's path unit watches.
 * - `config.json`, written here: the nightly update on or off, and its hour.
 * - `status.json`, written by the host: what it is doing and did last, and
 *   whether a newer commit whose checks passed waits. Shown, never obeyed.
 * - `announced` and `held-announced`, written here: the commits KOS last
 *   told the owner it was updated to, and needed a hand update for, so each
 *   is said once.
 * - `failed-announced`, written here: the failure KOS last told the owner
 *   of, kept while the last update is that failure, so it is said once.
 *
 * On a Mac there is no updater, and none of these files is there.
 */
export function updateDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.KOS_UPDATE_DIR?.trim() || join(homedir(), ".kos", "update");
}

/** The host ticks every five minutes; one not heard from in this long is not running. */
export const UPDATER_STALE_MS = 15 * 60_000;
/** The most of a file of the host's this reads: a status is a few hundred bytes. */
const STATUS_MAX = 16_384;
/** A line of the host's, as shown: its own words, kept short and on one line. */
const LINE_MAX = 300;
/** An update the host told of this long ago or more is not news at a restart. */
const ANNOUNCE_WITHIN_MS = 6 * 3_600_000;
export const DEFAULT_UPDATE_HOUR = 4;

export type UpdaterState = "idle" | "waiting" | "building" | "starting";
export type UpdateResult = "updated" | "built" | "refused" | "failed" | "skipped" | "held";
export type ChecksState = "success" | "pending" | "failure" | "full-failure" | "none" | "unreachable";

export interface UpdateStatus {
  /** When the host last ticked, ms. */
  tick: number;
  enabled: boolean;
  hour: number;
  tz: string;
  branch: string | null;
  /** Why the host did not take the nightly setting. */
  problem: string | null;
  state: UpdaterState;
  detail: string | null;
  checkedAt: number | null;
  /** An Update now the host took and is still working on, since when, ms. */
  requested: number | null;
  /** Why the host's last look at origin saw nothing; null when it saw it, and from an updater that does not say. */
  checkProblem: string | null;
  /** When the host takes another Update now, and another Check now, ms: it takes a few of each an hour. Null when it takes one now. */
  nextAsk: number | null;
  nextCheck: number | null;
  /** The head of the branch on origin, when it is not what KOS runs. */
  /** `held`: the files in it that the host never takes unattended (Compose, images, the updater, workflows). */
  available: { sha: string; count: number | null; ci: ChecksState; held: string[] } | null;
  last: { result: UpdateResult; from: string | null; to: string | null; started: number | null; finished: number | null; error: string | null } | null;
}

export interface UpdateConfig {
  enabled: boolean;
  hour: number;
}

const SHA = /^[0-9a-f]{40}$/;
const STATES: readonly UpdaterState[] = ["idle", "waiting", "building", "starting"];
const RESULTS: readonly UpdateResult[] = ["updated", "built", "refused", "failed", "skipped", "held"];
/** A file of the repository, as the host names one an update would change; a symlink is marked so. */
const REPO_FILE = /^[A-Za-z0-9._/-]{1,200}( \(a symlink\))?$/;
/** What stands for a held file whose name is not plain: it is still held, and still counted. */
export const ODD_NAME = "(a file with an unusual name)";
const CHECKS: readonly ChecksState[] = ["success", "pending", "failure", "full-failure", "none", "unreachable"];

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => (list.includes(v as T) ? (v as T) : undefined);
const line = (v: unknown): string | null => (typeof v === "string" && v ? v.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, " ").slice(0, LINE_MAX) : null);
const sha = (v: unknown): string | null => (typeof v === "string" && SHA.test(v) ? v : null);
/** A time the host wrote, in seconds, as ms. */
const when = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v * 1000) : null);
const hourOf = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 23 ? v : undefined);

function readSmall(file: string, max: number): string | null {
  try {
    if (statSync(file).size > max) return null;
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** The host's status, each field checked; null when there is none or it is not the host's shape. */
export function readUpdateStatus(dir: string): UpdateStatus | null {
  const text = readSmall(join(dir, "status.json"), STATUS_MAX);
  if (text === null) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || raw.v !== 1) return null;
  const tick = when(raw.tick);
  const state = oneOf(STATES, raw.state);
  if (tick === null || !state) return null;
  const avail = raw.available as Record<string, unknown> | null | undefined;
  const last = raw.last as Record<string, unknown> | null | undefined;
  const availSha = sha(avail?.sha);
  const result = oneOf(RESULTS, last?.result);
  return {
    tick,
    enabled: raw.enabled === true,
    hour: hourOf(raw.hour) ?? DEFAULT_UPDATE_HOUR,
    tz: typeof raw.tz === "string" && /^[A-Za-z0-9_+/-]{1,64}$/.test(raw.tz) ? raw.tz : "UTC",
    branch: typeof raw.branch === "string" && /^[A-Za-z0-9._/-]{1,100}$/.test(raw.branch) ? raw.branch : null,
    problem: line(raw.problem),
    state,
    detail: line(raw.detail),
    checkedAt: when(raw.checkedAt),
    requested: when(raw.requested),
    checkProblem: line(raw.checkProblem),
    nextAsk: when(raw.nextAsk),
    nextCheck: when(raw.nextCheck),
    available: availSha
      ? {
          sha: availSha,
          count: typeof avail?.count === "number" && Number.isInteger(avail.count) && avail.count >= 0 ? avail.count : null,
          ci: oneOf(CHECKS, avail?.ci) ?? "unreachable",
          held: Array.isArray(avail?.held) ? avail.held.slice(0, 20).map((f) => (typeof f === "string" && REPO_FILE.test(f) ? f : ODD_NAME)) : [],
        }
      : null,
    last: result
      ? { result, from: sha(last?.from), to: sha(last?.to), started: when(last?.started), finished: when(last?.finished), error: line(last?.error) }
      : null,
  };
}

/** Written whole: a temporary file beside it, then moved into place, so the host never reads half. */
function writeWhole(dir: string, name: string, body: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const tmp = join(dir, `.${name}.${process.pid}.${Date.now()}`);
  writeFileSync(tmp, body, { mode: 0o600, flag: "wx" });
  renameSync(tmp, join(dir, name));
}

/**
 * Asks the host's updater to update now, or to look at origin and change
 * nothing. The request says only that, when, and by whom: the host updates
 * the branch its checkout is on, to the head whose checks passed, once no
 * chat is mid-turn, as at night.
 */
export function requestUpdate(dir: string, action: "update" | "check", now: number = Date.now()): void {
  // The host reads one request, and an update looks first: a check never takes its place.
  if (action === "check" && pendingRequest(dir) !== null) return;
  writeWhole(join(dir, "requests"), "request.json", `${JSON.stringify({ v: 1, action, at: now, by: "dashboard" })}\n`);
}

/** When an Update now or a Check now was asked for that the host has not yet taken, ms; null when none waits. */
export function pendingRequest(dir: string): number | null {
  const text = readSmall(join(dir, "requests", "request.json"), 1024);
  if (text === null) return null;
  try {
    const at = (JSON.parse(text) as { at?: unknown }).at;
    return typeof at === "number" && Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

/** The nightly setting as kept here; on at 04:00 until the owner says otherwise. */
export function readUpdateConfig(dir: string): UpdateConfig {
  const text = readSmall(join(dir, "config.json"), 1024);
  const fallback = { enabled: true, hour: DEFAULT_UPDATE_HOUR };
  if (text === null) return fallback;
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    return { enabled: typeof raw.enabled === "boolean" ? raw.enabled : fallback.enabled, hour: hourOf(raw.hour) ?? fallback.hour };
  } catch {
    return fallback;
  }
}

/** Keeps a change to the nightly setting over what is kept; a value out of range is refused. */
export function saveUpdateConfig(dir: string, patch: { enabled?: unknown; hour?: unknown }): UpdateConfig {
  if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") throw new Error("enabled is true or false");
  if (patch.hour !== undefined && hourOf(patch.hour) === undefined) throw new Error("hour is a whole number from 0 to 23");
  const next = { ...readUpdateConfig(dir), ...(patch.enabled !== undefined ? { enabled: patch.enabled as boolean } : {}), ...(patch.hour !== undefined ? { hour: patch.hour as number } : {}) };
  // Only the fields the host takes, in the shape it checks for.
  writeWhole(dir, "config.json", `${JSON.stringify({ v: 1, enabled: next.enabled, hour: next.hour })}\n`);
  return next;
}

/** A newer commit to update to: the host's, once its checks passed, when it is not the one KOS runs. */
export function availableUpdate(version: KosVersion | null, status: UpdateStatus | null): { sha: string; count: number | null; held: string[] } | null {
  const avail = status?.available;
  if (!avail || avail.ci !== "success" || avail.sha === version?.sha) return null;
  return { sha: avail.sha, count: avail.count, held: avail.held };
}

const versionFact = (sha: string): NoticeFact => ({ name: "Version", value: sha.slice(0, 7), code: true });
const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/** The updater's sentence on a failure (scripts/vm/update.sh), as facts: the step where it names one, else its own words. */
function failure(said: string, from: string | null): NoticeFact[] {
  const words = said
    .replace(/\s*\(journalctl[^)]*\)|;? ?see journalctl .*$/g, "")
    .replace(/; (KOS runs as it was|Update now tries again)$/, "")
    .replace(/\.$/, "");
  const running: NoticeFact[] = from && /KOS runs as it was/.test(said) ? [{ name: "Running", value: from.slice(0, 7), code: true }] : [];
  const stopped = (step: string): NoticeFact => ({ name: "Stopped at", value: sentence(step) });
  if (/^the build of \w+ failed$/.test(words)) return [stopped("the build"), ...running];
  const start = /^the new build does not start: (.+)$/.exec(words);
  if (start) return [stopped("the start check"), ...running, { name: "Error", value: sentence(start[1]!), long: true, outside: true }];
  const row = /^not tried: (\d+) updates in a row failed while (.+)$/.exec(words);
  if (row) return [stopped(row[2]!), { name: "Failed", value: `${row[1]} in a row` }];
  const step = /^the updater stopped while (.+?)(?: \(exit \d+\))?$/.exec(words);
  if (step) return [stopped(step[1]!), ...running];
  return [...running, { name: "Error", value: sentence(words) || "None given", long: true, outside: true }];
}

/**
 * What the owner is told when an update waits for their hand: a newer
 * commit whose checks passed changes what the host runs as root, or the
 * host refused its Compose project. Once a commit; its button opens the
 * steps.
 */
export function heldNotice(status: UpdateStatus | null, dir: string): KosNotice | null {
  const last = status?.last;
  const avail = status?.available;
  const sha = last?.result === "held" && last.to ? last.to : avail && avail.ci === "success" && avail.held.length > 0 ? avail.sha : null;
  if (!sha) return null;
  if (readSmall(join(dir, "held-announced"), 100)?.trim() === sha) return null;
  try {
    writeWhole(dir, "held-announced", `${sha}\n`);
  } catch {
    return null;
  }
  const why: NoticeFact[] =
    avail?.sha === sha && avail.held.length > 0
      ? [{ name: "Changes", value: few(avail.held), code: true, outside: true }]
      : last?.error
        ? [{ name: "Reason", value: sentence(last.error.replace(/^needs a hand update: /, "")), long: true, outside: true }]
        : [];
  return notice({ title: "Update needs you", tone: "needs-you", facts: [versionFact(sha), ...why], open: places.updates("Open the steps") });
}

/**
 * What the owner is told when an update failed, or the nightly update
 * stopped trying after failing the same way: once a failure (the same words
 * night after night are one failure), and again after anything else
 * happened in between.
 */
export function failedNotice(status: UpdateStatus | null, dir: string): KosNotice | null {
  const last = status?.last;
  if (!status || last?.result !== "failed") {
    // Only once the host said something else: a status that cannot be read forgets nothing.
    if (status) {
      try {
        rmSync(join(dir, "failed-announced"), { force: true });
      } catch {
        // Kept: the same failure after this is then not said again, the lesser harm.
      }
    }
    return null;
  }
  const what = last.error ?? "see journalctl -u kos-update";
  const key = `${last.to ?? ""} ${what}`.trim();
  // A line of the host's is LINE_MAX characters, of up to four bytes each.
  if (readSmall(join(dir, "failed-announced"), LINE_MAX * 4 + 100)?.trim() === key) return null;
  try {
    writeWhole(dir, "failed-announced", `${key}\n`);
  } catch {
    return null;
  }
  return notice({ title: "Update failed", tone: "failed", facts: [...(last.to ? [versionFact(last.to)] : []), ...failure(what, last.from)], open: places.updates() });
}

/**
 * What the owner is told at the first start on a commit the updater moved
 * KOS to: once, by the commit, and only while it is news. Every restart
 * locks a passphrase vault, so it says so when it is.
 */
export function updateNotice(version: KosVersion | null, status: UpdateStatus | null, dir: string, vaultLocked: boolean, now: number = Date.now()): KosNotice | null {
  const last = status?.last;
  if (!version || !last || last.result !== "updated" || last.to !== version.sha) return null;
  if (last.finished === null || now - last.finished > ANNOUNCE_WITHIN_MS) return null;
  if (readSmall(join(dir, "announced"), 100)?.trim() === version.sha) return null;
  try {
    writeWhole(dir, "announced", `${version.sha}\n`);
  } catch {
    // Not kept: the next restart may say it again, which is better than never.
  }
  const facts = [{ name: "Version", value: version.short, code: true as const }];
  return vaultLocked
    ? notice({ title: "KOS updated, vault locked", tone: "needs-you", facts, open: places.secrets("Unlock the vault") })
    : notice({ title: "KOS updated", facts, open: places.updates() });
}

/** What Settings, System shows of updates. */
export interface UpdateView {
  version: KosVersion | null;
  /** The host's updater has written a status: KOS runs on a VM with one. */
  installed: boolean;
  /** It ticked lately. */
  running: boolean;
  status: UpdateStatus | null;
  config: UpdateConfig;
  /** An Update now or a Check now not yet taken by the host, ms. */
  requested: number | null;
  available: { sha: string; count: number | null } | null;
}

export function updateView(version: KosVersion | null, dir: string, now: number = Date.now()): UpdateView {
  const status = readUpdateStatus(dir);
  return {
    version,
    installed: status !== null,
    running: status !== null && now - status.tick < UPDATER_STALE_MS,
    status,
    config: readUpdateConfig(dir),
    requested: pendingRequest(dir),
    available: availableUpdate(version, status),
  };
}
