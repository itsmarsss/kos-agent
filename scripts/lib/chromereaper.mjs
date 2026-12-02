// Stops every Chrome a vitest worker started once the worker goes, and deletes the kos- temp folder holding its profile.
//
// node chromereaper.mjs <worker pid> <temp folder>
//
// A Chrome test's afterAll stops its Chrome, but never runs when the run is
// interrupted (Ctrl-C, a kill), and a test that timed out can start another
// Chrome after it. ChromeHost starts Chrome detached, so it outlives the worker under
// launchd for days. Nothing inside the worker can be trusted to clean up:
// Ctrl-C kills it outright, and one whose vitest went first spins on its
// broken channel and never handles a signal. So this runs beside it: it
// notes each Chrome the worker starts, and when the worker exits, or its
// vitest has gone (the run was interrupted, and the worker is killed too), it
// kills those Chromes with every process under them, waits for them to exit
// and deletes their folders, as scripts/lib/headless.mjs does for a script.

import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";

/** How often the worker's children are looked at: a Chrome started and the run interrupted within it is missed. */
const POLL_MS = 100;
/** How long killed processes have to exit before their folders are deleted regardless. */
const EXIT_MS = 5000;

const [worker, tmp] = [Number(process.argv[2]), process.argv[3]];
// Folders are deleted under it: never the home folder, never a guess.
if (!worker || !tmp || resolve(tmp) === resolve(homedir())) process.exit(1);
/** A folder mkdtemp made for a test: kos-, a name, six random characters. */
const TEST_FOLDER = /^kos-[a-z0-9-]+-[A-Za-z0-9]{6}$/;

const run = (command, args) => {
  try {
    return execFileSync(command, args, { encoding: "utf8", timeout: 5000 });
  } catch {
    // pgrep says nothing matched, and ps that no such process is left, by failing.
    return "";
  }
};

/** Processes with their parent's id and command line: every one, or those given. */
function processes(pids) {
  return run("ps", [...(pids ? ["-p", pids.join(",")] : ["-A"]), "-ww", "-o", "pid=,ppid=,command="])
    .split("\n")
    .flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }] : [];
    });
}

/** The test's mkdtemp folder straight under the temp folder that holds a profile. */
function folderOf(command) {
  const profile = /--user-data-dir=(\S+)/.exec(command)?.[1];
  const top = profile && relative(tmp, profile).split(sep)[0];
  return top && TEST_FOLDER.test(top) ? join(tmp, top) : undefined;
}

const kill = (pid) => {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    /* gone */
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The Chromes the worker started, by id, with their command lines, kept
 * after one exits: the worker's children can no longer be listed once it has
 * gone, and a process given the same id later is told apart by its command.
 */
const chromes = new Map();

async function reap() {
  const table = processes();
  const doomed = new Set(table.filter((p) => chromes.get(p.pid) === p.command).map((p) => p.pid));
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of table) {
      if (doomed.has(p.ppid) && !doomed.has(p.pid)) {
        doomed.add(p.pid);
        grew = true;
      }
    }
  }
  doomed.forEach(kill);
  for (const deadline = Date.now() + EXIT_MS; [...doomed].some(alive) && Date.now() < deadline; ) await sleep(100);
  // Every one the worker started, gone or not: its afterAll will not delete them now.
  for (const folder of new Set([...chromes.values()].map(folderOf))) {
    try {
      if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      /* one still held; the others go */
    }
  }
}

/** The worker's parent and when it started, or nothing when ps could not say. */
function workerNow() {
  const m = /^\s*(\d+)\s+(.+)$/.exec(run("ps", ["-p", String(worker), "-o", "ppid=,lstart="]).trim());
  return m ? { ppid: Number(m[1]), started: m[2] } : undefined;
}

/** The worker as first seen: its parent is its vitest, and one with another start time is a process given its id later. */
let first;
/** The worker's command line: a child still showing it has forked and not yet become what it runs. */
let forked;
/** Children that became something other than a Chrome, not looked at again. */
const others = new Set([process.pid]);
for (;;) {
  const now = alive(worker) ? workerNow() : undefined;
  first ??= now;
  forked ??= processes([worker])[0]?.command;
  const gone = !alive(worker) || (now !== undefined && now.started !== first.started);
  const orphaned = !gone && now !== undefined && now.ppid !== first.ppid;
  if (gone || orphaned) {
    if (orphaned) kill(worker);
    await reap();
    process.exit(0);
  }
  const children = run("pgrep", ["-P", String(worker)]).split(/\s+/).filter(Boolean).map(Number);
  // One that has exited is forgotten, so a Chrome later given its id is looked at.
  for (const pid of others) if (pid !== process.pid && !children.includes(pid)) others.delete(pid);
  // A Chrome's command line is read again each time: a launcher script (google-chrome on Linux) execs into Chrome under the same id.
  const looked = children.filter((pid) => !others.has(pid));
  for (const p of looked.length ? processes(looked) : []) {
    if (p.ppid !== worker) continue;
    if (p.command.includes("--user-data-dir=")) chromes.set(p.pid, p.command);
    else if (forked !== undefined && p.command !== forked) others.add(p.pid);
  }
  await sleep(POLL_MS);
}
