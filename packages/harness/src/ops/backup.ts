import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { promisify } from "node:util";

import Database from "better-sqlite3";

import type { Db } from "../store/db.js";

const exec = promisify(execFile);

export interface Snapshot {
  sha: string;
  message: string;
  date: string;
}

export interface BackupAuthor {
  name: string;
  email: string;
}

/**
 * Timed git snapshots of the workspace. The workspace has its own git repo,
 * separate from the source tree, so the whole system backs up by committing one
 * folder. Rollback restores files from a snapshot (the DB-file restore the
 * migrate primitive relies on instead of reverse DDL).
 *
 * The database is committed as a copy, never as itself: kos.sqlite is live
 * and in WAL mode, so the file, its -wal and its -shm read at three moments
 * are a torn database. Each snapshot first takes a copy through SQLite's
 * backup API into DB_SNAPSHOT, which is what history holds. A restore checks
 * that copy out; with the host stopped, it replaces kos.sqlite, and the old
 * -wal and -shm are deleted, not kept beside it. The workspace's .kos folder
 * (logs, caches, scratch, the host's own state) is never committed: a restore
 * needs nothing in it.
 */
/** How deep to look for nested repos. Sites live two or three down. */
const SCAN_DEPTH = 5;

/** Marks the block this writes, so anything above it is left alone. */
const MARKER = "# kos: folders with their own git repo";

/**
 * Never in a snapshot, wherever they are: Claude Code's own records (a
 * transcript holds every tool result), left by a build or chat from before
 * they were kept outside the workspace. A project's own .claude settings
 * stay in.
 */
const UNKEPT = ["**/.claude/projects/", "**/.claude/todos/", "**/.claude/statsig/", ".claude.json", "/kos.sqlite", "/kos.sqlite-wal", "/kos.sqlite-shm", "/kos.sqlite-journal", "/kos.snapshot.sqlite.part", "/kos.snapshot.sqlite-wal", "/kos.snapshot.sqlite-shm", "/kos.snapshot.sqlite-journal", "/.kos/"];

/** A tracked path under one of those. */
const UNKEPT_PATH = /(^|\/)(\.claude\/(projects|todos|statsig)\/|\.claude\.json$)|^kos\.sqlite(-wal|-shm|-journal)?$|^kos\.snapshot\.sqlite(\.part|-wal|-shm|-journal)$|^\.kos\//;

/** The backup repo's git dir, from the workspace's root: inside .kos, hidden from every jailed program. */
export const BACKUP_GIT_DIR = ".kos/backup.git";

/** The database as a snapshot keeps it: a consistent copy, at the workspace's root. */
export const DB_SNAPSHOT = "kos.snapshot.sqlite";

/** How often the repo is tidied: after a snapshot, at most this often. */
export const MAINTAIN_EVERY_MS = 24 * 60 * 60 * 1000;

/**
 * Unreachable objects younger than this stay: one a snapshot is writing
 * right now is unreachable until its commit lands.
 */
const PRUNE_EXPIRE = "1.day.ago";

/** The whole tidy-up's time budget; a step still running past it is killed. */
const MAINTAIN_BUDGET_MS = 10 * 60 * 1000;

/** After a tidy-up that failed, how long until the next may try. */
const MAINTAIN_RETRY_MS = 60 * 60 * 1000;

/** In the git dir: when the repo may next be tidied, in ms since the epoch. */
const MAINTAINED = "kos-maintained";

/** An index.lock this old is left by a git that died, not one still running. */
const STALE_LOCK_MS = 60 * 60 * 1000;

/** Room for git's output: a large workspace's ls-files or status runs to megabytes. */
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

/** Of a snapshot's skipped files, how many a note names, and how much of each name. */
const NOTE_NAMES = 20;
const NOTE_NAME_MAX = 200;

/**
 * A snapshot's skipped files, said in a line bound for the owner's notice,
 * Discord's upkeep thread and a terminal. The names are anyone's to write:
 * each is inline code, stripped of control characters, backticks and the
 * <, > and @ that make a mention, and cut short, so a file called <@id>
 * neither pings nor formats.
 */
export function unreadableNote(skipped: readonly string[]): string {
  const shown = skipped.slice(0, NOTE_NAMES).map((name) => {
    const plain = name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "").replace(/[`<>@]/g, "");
    return `\`${plain.length > NOTE_NAME_MAX ? `${plain.slice(0, NOTE_NAME_MAX)}...` : plain}\``;
  });
  const more = skipped.length > NOTE_NAMES ? ` and ${skipped.length - NOTE_NAMES} more` : "";
  return `backed up all but ${skipped.length} unreadable: ${shown.join(", ")}${more}`;
}

/** What one snapshot did. */
export interface SnapshotTaken {
  /** The commit, or null when nothing changed. */
  sha: string | null;
  /** Files git could not read, left out of this snapshot; their last committed copy stays as it was. */
  skipped: string[];
}

export class WorkspaceBackup {
  private upkeep: Promise<boolean> | null = null;
  /** Git commands of this instance still running: a lock is only cleared when none is. */
  private running = 0;

  constructor(
    private readonly root: string,
    private readonly author: BackupAuthor = { name: "KOS", email: "kos@local" },
    /** The live database, copied into DB_SNAPSHOT before each commit. */
    private readonly db?: Pick<Db, "backup">,
    private readonly now: () => number = Date.now,
  ) {}

  /** The database copied whole through SQLite's backup API, then moved into place, so a snapshot never holds half of one. */
  private async copyDb(): Promise<void> {
    if (!this.db) return;
    const part = join(this.root, `${DB_SNAPSHOT}.part`);
    rmSync(part, { force: true });
    await this.db.backup(part);
    // Out of WAL mode, so the copy is one file: opened later, it grows no -wal or -shm beside it.
    const copy = new Database(part);
    try {
      copy.pragma("journal_mode = DELETE");
    } finally {
      copy.close();
    }
    renameSync(part, join(this.root, DB_SNAPSHOT));
  }

  /** Where the backup repo's own files are: under .kos, which no jailed program reads. */
  private get gitDir(): string {
    return join(this.root, BACKUP_GIT_DIR);
  }

  private async git(args: string[], timeout = 0): Promise<{ stdout: string; stderr: string }> {
    this.running++;
    try {
      // LC_ALL=C: git's messages in English whatever the host's language, so the ones read here parse.
      return await exec("git", [`--git-dir=${this.gitDir}`, `--work-tree=${this.root}`, ...args], { cwd: this.root, timeout, maxBuffer: GIT_MAX_BUFFER, env: { ...process.env, LC_ALL: "C" } });
    } finally {
      this.running--;
    }
  }

  /**
   * Move a backup repo an older KOS kept at the workspace's root, .git, to
   * BACKUP_GIT_DIR. At the root, its objects (every old copy of the
   * database) were readable by any program a chat ran, and every folder in
   * the workspace sat inside it, so a chat's `git commit` in a project wrote
   * into the backup's history. core.worktree keeps it pointed at the root.
   */
  moveLegacyRepo(): void {
    const legacy = join(this.root, ".git");
    if (!existsSync(legacy) || existsSync(this.gitDir) || !statSync(legacy).isDirectory()) return;
    mkdirSync(dirname(this.gitDir), { recursive: true });
    renameSync(legacy, this.gitDir);
    execFileSync("git", [`--git-dir=${this.gitDir}`, "config", "core.worktree", this.root]);
  }

  /** Initialize the workspace's backup repo if it does not exist yet, moving an older one into place first. */
  async ensureRepo(): Promise<void> {
    this.moveLegacyRepo();
    if (!existsSync(this.gitDir)) {
      mkdirSync(dirname(this.gitDir), { recursive: true });
      await exec("git", ["init", "-q", `--separate-git-dir=${this.gitDir}`, this.root]);
      // init leaves a .git file at the root naming the repo; the repo is found by its path alone.
      rmSync(join(this.root, ".git"), { force: true });
      await this.git(["config", "core.worktree", this.root]);
      // A new repo holds no garbage: its first tidy is a full interval away.
      writeFileSync(join(this.gitDir, MAINTAINED), String(this.now() + MAINTAIN_EVERY_MS));
    }
  }

  /**
   * Folders inside the workspace that carry their own git repo.
   *
   * builds.run points Claude Code at a site folder, and one of the first
   * things it does there is `git init`. Git will not add such a folder as
   * ordinary files: with commits it becomes a gitlink, and without any it
   * fails outright with "does not have a commit checked out", which took the
   * whole snapshot down with it.
   */
  private nestedRepos(): string[] {
    const found: string[] = [];
    const walk = (dir: string, depth: number): void => {
      if (depth > SCAN_DEPTH) return;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name === "node_modules" || (dir === this.root && entry.name === ".kos")) continue;
        const full = join(dir, entry.name);
        if (entry.name === ".git") continue;
        if (existsSync(join(full, ".git"))) {
          // Its own repo, so its own history covers it. Not descended into:
          // repos inside repos are that repo's problem.
          found.push(relative(this.root, full).split(sep).join("/"));
          continue;
        }
        walk(full, depth + 1);
      }
    };
    walk(this.root, 0);
    return found.sort();
  }

  /**
   * Keep nested repos out of the way of `git add -A`.
   *
   * Written to .git/info/exclude rather than .gitignore because it is this
   * machine's mechanical detail, not a fact about the workspace, and a
   * .gitignore in the workspace root is the owner's to write.
   */
  private syncExcludes(): string[] {
    const nested = this.nestedRepos();
    const path = join(this.gitDir, "info", "exclude");
    const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
    const kept = existing
      .split("\n")
      .slice(
        0,
        existing.includes(MARKER)
          ? existing.split("\n").indexOf(MARKER)
          : undefined,
      )
      .join("\n")
      .replace(/\n+$/, "");
    const block = [MARKER, ...nested.map((p) => `/${p}/`), ...UNKEPT].join("\n");
    const next = `${kept ? `${kept}\n` : ""}${block}\n`;
    if (next !== existing) writeFileSync(path, next);
    return nested;
  }

  /**
   * Take out of the index what an older snapshot committed before it was
   * excluded: an exclude only stops new files, and a tracked transcript would
   * go on being committed. The files stay on disk; history keeps old copies.
   */
  private async untrackUnkept(): Promise<void> {
    const { stdout } = await this.git(["ls-files"]);
    const unkept = stdout.split("\n").filter((path) => UNKEPT_PATH.test(path));
    if (unkept.length > 0) await this.git(["rm", "-r", "-q", "--cached", "--", ...unkept]);
  }

  /** Folders the backup is deliberately not covering, and why it is not. */
  async excluded(): Promise<string[]> {
    return this.nestedRepos();
  }

  /** Files the snapshot actually covers. */
  async tracked(): Promise<string[]> {
    const { stdout } = await this.git(["ls-files"]);
    return stdout.trim().split("\n").filter(Boolean);
  }

  /** Commit the current workspace state. Returns the sha, or null if unchanged. */
  async snapshot(message?: string): Promise<string | null> {
    return (await this.take(message)).sha;
  }

  /**
   * Commit the current workspace state, saying what it had to leave out.
   * Then, in the background, the repo is tidied if it is due (maintain).
   */
  async take(message?: string): Promise<SnapshotTaken> {
    try {
      return await this.commit(message ?? `snapshot ${new Date().toISOString()}`);
    } finally {
      // A failed snapshot leaves the most garbage, so it is tidied after too. Never awaited: a snapshot taken in a turn does not wait on a repack.
      void this.maintain().catch(() => undefined);
    }
  }

  private async commit(msg: string): Promise<SnapshotTaken> {
    // Before add, because a folder that gained its own repo since the last
    // snapshot is exactly the case that used to break this.
    this.syncExcludes();
    this.clearStaleLock();
    await this.copyDb();
    await this.untrackUnkept();
    const skipped = await this.addWorkspace();
    // The database copy, by far the largest file, is added only once the
    // rest of the workspace went in (addWorkspace says why).
    if (existsSync(join(this.root, DB_SNAPSHOT))) await this.git(["add", "--", DB_SNAPSHOT]);
    else await this.git(["rm", "-q", "--cached", "--ignore-unmatch", "--", DB_SNAPSHOT]);
    // What is staged, not the work tree: a skipped file still differs there.
    const { stdout: staged } = await this.git(["diff", "--cached", "--name-only"]);
    if (staged.trim() === "") return { sha: null, skipped };
    await this.git([
      "-c",
      `user.name=${this.author.name}`,
      "-c",
      `user.email=${this.author.email}`,
      "commit",
      "-q",
      "-m",
      msg,
    ]);
    const { stdout } = await this.git(["rev-parse", "HEAD"]);
    return { sha: stdout.trim(), skipped };
  }

  /**
   * Stage the workspace but the database copy. Returns the files git could not read.
   *
   * Every file add hashes is written as an object before the index is, so
   * an add that fails partway or is killed leaves what it hashed
   * unreachable (maintain prunes it). One unreadable file used to fail the
   * add, and with it every snapshot after, until someone noticed: now the
   * add is retried past it, and the snapshot says what it left out.
   */
  private async addWorkspace(): Promise<string[]> {
    const add = ["add", "-A", "--", ".", `:(exclude)${DB_SNAPSHOT}`];
    try {
      await this.git(add);
      return [];
    } catch {
      try {
        await this.git([...add.slice(0, 2), "--ignore-errors", ...add.slice(2)]);
        return [];
      } catch (err) {
        // With --ignore-errors, git indexes what it can and exits 1 naming the
        // rest. A file's name can hold a newline and so a line of its own: only
        // a name git also still lists as not staged counts.
        const stderr = (err as { stderr?: string }).stderr ?? "";
        const named = [...stderr.matchAll(/^error: unable to index file '(.+)'$/gm)].map((m) => m[1] ?? "");
        const unstaged = new Set(
          [
            (await this.git(["ls-files", "-z", "-m", "--", ".", `:(exclude)${DB_SNAPSHOT}`])).stdout,
            (await this.git(["ls-files", "-z", "--others", "--exclude-standard", "--", ".", `:(exclude)${DB_SNAPSHOT}`])).stdout,
          ].flatMap((out) => out.split("\0")),
        );
        const skipped = named.filter((name) => unstaged.has(name));
        if (skipped.length === 0) throw err;
        return skipped;
      }
    }
  }

  /**
   * Remove an index.lock a killed git left behind, which would fail every
   * add after it. Only when old, and only when no git of this instance runs;
   * a git another process is running would not hold its lock an hour.
   */
  private clearStaleLock(): void {
    const lock = join(this.gitDir, "index.lock");
    if (this.running > 0 || !existsSync(lock)) return;
    if (Date.now() - statSync(lock).mtimeMs >= STALE_LOCK_MS) rmSync(lock, { force: true });
  }

  /**
   * Tidy the repo, at most once per MAINTAIN_EVERY_MS: pack loose objects,
   * then prune unreachable ones older than PRUNE_EXPIRE, which is what an
   * aborted snapshot leaves (each a whole database copy). Git's own auto gc
   * never got to them: it waits for thousands of loose objects, and prunes
   * only after two weeks. Nothing reachable from a ref, a reflog or the index
   * is pruned, so every snapshot list() shows can still be restored. Resolves
   * whether it ran; a call while one runs joins it. A failure is logged,
   * and tried again after MAINTAIN_RETRY_MS rather than a day later.
   */
  maintain(): Promise<boolean> {
    this.upkeep ??= this.tidy().finally(() => {
      this.upkeep = null;
    });
    return this.upkeep;
  }

  private async tidy(): Promise<boolean> {
    if (!existsSync(this.gitDir)) return false;
    const stamp = join(this.gitDir, MAINTAINED);
    const due = existsSync(stamp) ? Number(readFileSync(stamp, "utf8")) : Number.NaN;
    const now = this.now();
    // A stamp further out than one interval was written by a clock since set back: stale.
    if (now < due && due - now <= MAINTAIN_EVERY_MS) return false;
    // Stamped first: a run that overruns is not retried on every snapshot.
    writeFileSync(stamp, String(now + MAINTAIN_EVERY_MS));
    const deadline = Date.now() + MAINTAIN_BUDGET_MS;
    const left = (): number => Math.max(1, deadline - Date.now());
    try {
      await this.git(["repack", "-d", "-q"], left());
      await this.git(["prune", `--expire=${PRUNE_EXPIRE}`], left());
      // Folds the daily packs together once there are enough of them; in the foreground, so the budget holds it.
      await this.git(["-c", "gc.autoDetach=false", "gc", "--auto", "--quiet"], left());
      return true;
    } catch (err) {
      console.error(`[backup] upkeep failed: ${err instanceof Error ? err.message : String(err)}`);
      if (existsSync(this.gitDir)) writeFileSync(stamp, String(now + MAINTAIN_RETRY_MS));
      return false;
    }
  }

  async list(limit = 20): Promise<Snapshot[]> {
    const { stdout } = await this.git([
      "log",
      `-${limit}`,
      "--pretty=%H%x09%s%x09%cI",
    ]);
    return stdout
      .trim()
      .split("\n")
      .filter((l) => l.length > 0)
      .map((line) => {
        const [sha, message, date] = line.split("\t");
        return { sha: sha ?? "", message: message ?? "", date: date ?? "" };
      });
  }

  /** Restore tracked files from a snapshot into the working tree: the database as DB_SNAPSHOT, for a stopped host to put in place. */
  async restore(sha: string): Promise<void> {
    await this.git(["checkout", sha, "--", "."]);
  }
}
