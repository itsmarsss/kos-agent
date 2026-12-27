import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Database from "better-sqlite3";

import { Workspace } from "../store/workspace.js";
import { BACKUP_GIT_DIR, DB_SNAPSHOT, MAINTAIN_EVERY_MS, unreadableNote, WorkspaceBackup } from "./backup.js";

/** git on the workspace's backup repo, as a test reaches it by hand. */
const backupGit = (root: string, args: string[]): string => execFileSync("git", [`--git-dir=${join(root, BACKUP_GIT_DIR)}`, `--work-tree=${root}`, ...args], { cwd: root }).toString();

/** Each test runs git a dozen times, with a repack beside it: past the default 5 s on a loaded runner. */
const GIT_HEAVY = { timeout: 20_000 };

describe("WorkspaceBackup", GIT_HEAVY, () => {
  let root: string;
  let backup: WorkspaceBackup;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-backup-"));
    backup = new WorkspaceBackup(root);
  });

  afterEach(async () => {
    // The upkeep a snapshot started, done before its repo goes.
    await backup.maintain();
    rmSync(root, { recursive: true, force: true });
  });

  it("snapshots, lists, and restores workspace state", async () => {
    await backup.ensureRepo();
    const file = join(root, "data.txt");

    writeFileSync(file, "v1");
    const s1 = await backup.snapshot("first");
    expect(s1).toBeTruthy();

    writeFileSync(file, "v2");
    const s2 = await backup.snapshot("second");
    expect(s2).toBeTruthy();

    expect(await backup.list()).toHaveLength(2);

    await backup.restore(s1!);
    expect(readFileSync(file, "utf8")).toBe("v1");
  });

  it("leaves out what a module or a daemon downloaded into its home, and keeps the rest of it", async () => {
    const put = (path: string): void => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), "{}");
    };
    for (const path of ["modules/m/data/.cache/uv/x", "modules/m/data/.npm/_logs/x", "projects/p/data/.npm/x", "modules/m/data/notes.json", "modules/m/data/.config/x"]) put(path);
    await backup.ensureRepo();
    await backup.snapshot("one");
    expect(await backup.tracked()).toEqual(["modules/m/data/.config/x", "modules/m/data/notes.json"]);
  });

  it("never snapshots Claude Code's own records, wherever a build left them, and keeps a project's .claude settings", async () => {
    await backup.ensureRepo();
    const put = (path: string, body = "{}"): void => {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), body);
    };
    put("sites/app/index.html", "<p>hi</p>");
    put("sites/app/.claude/settings.json");
    // Committed before the exclude existed: taken out of the index, left on disk.
    put("sites/old/.claude/projects/t.jsonl");
    backupGit(root, ["add", "-f", "sites/old/.claude/projects/t.jsonl"]);
    for (const path of [".claude/projects/t.jsonl", "sites/app/.claude/projects/t.jsonl", "sites/app/.claude/todos/t.json", "sites/app/.claude/statsig/s", "sites/app/.claude.json"]) put(path);
    await backup.snapshot("with a build");
    expect(await backup.tracked()).toEqual(["sites/app/.claude/settings.json", "sites/app/index.html"]);
    expect(readFileSync(join(root, "sites/old/.claude/projects/t.jsonl"), "utf8")).toBe("{}");
  });

  it("commits a consistent copy of the database, never the live file, its WAL or the workspace's .kos", async () => {
    const ws = Workspace.open(root);
    try {
      const withDb = new WorkspaceBackup(root, undefined, ws.db);
      await withDb.ensureRepo();
      ws.db.exec("CREATE TABLE notes (body TEXT)");
      // Committed by an older snapshot: taken out of the index, left on disk.
      backupGit(root, ["add", "-f", "kos.sqlite"]);
      // In the WAL, not yet checkpointed into kos.sqlite: a copy of the file alone would lose it.
      ws.db.pragma("wal_autocheckpoint = 0");
      ws.db.prepare("INSERT INTO notes (body) VALUES (?)").run("only in the wal");
      mkdirSync(join(root, ".kos", "tmp"), { recursive: true });
      writeFileSync(join(root, ".kos", "daemon.log"), "raw host output");
      writeFileSync(join(root, ".kos", "tmp", "x"), "scratch");
      writeFileSync(join(root, "profile.json"), "{}");
      expect(await withDb.snapshot("with a db")).toBeTruthy();
      expect(await withDb.tracked()).toEqual([DB_SNAPSHOT, "profile.json"]);
      const copy = new Database(join(root, DB_SNAPSHOT), { readonly: true });
      expect(copy.prepare("SELECT body FROM notes").all()).toEqual([{ body: "only in the wal" }]);
      copy.close();
      // Nothing changed, nothing committed: the copy is the same bytes, and opening it left nothing beside it.
      expect(await withDb.snapshot("again")).toBeNull();
      await withDb.maintain();
    } finally {
      ws.close();
    }
  });

  it("never takes a .git at the root for its own, whose config could name a program", async () => {
    execFileSync("git", ["init", "-q"], { cwd: root });
    const ran = join(root, "ran");
    execFileSync("git", ["config", "core.fsmonitor", `touch ${ran}; false`], { cwd: root });
    writeFileSync(join(root, "notes.md"), "v1");
    await backup.ensureRepo();
    expect(await backup.snapshot("first")).toBeTruthy();
    expect(existsSync(ran)).toBe(false);
    expect(await backup.tracked()).toEqual(["notes.md"]);
    // It is left where it is, as it is.
    expect(readFileSync(join(root, ".git", "config"), "utf8")).toContain("fsmonitor");
    expect(backupGit(root, ["config", "--list", "--local"])).not.toContain("fsmonitor");
  });

  it("makes a new repo under .kos, with nothing at the root", async () => {
    await backup.ensureRepo();
    expect(existsSync(join(root, ".git"))).toBe(false);
    writeFileSync(join(root, "a.txt"), "a");
    expect(await backup.snapshot("first")).toBeTruthy();
    expect(backupGit(root, ["config", "core.worktree"]).trim()).toBe(root);
    // Outside the backup's own calls, the workspace is no repository: a chat's git in a project writes nothing into it.
    mkdirSync(join(root, "projects", "a"), { recursive: true });
    expect(() => execFileSync("git", ["rev-parse", "--git-dir"], { cwd: join(root, "projects", "a"), stdio: "pipe", env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(root) } })).toThrow();
  });

  it("returns null when there is nothing to commit", async () => {
    await backup.ensureRepo();
    writeFileSync(join(root, "x.txt"), "a");
    await backup.snapshot("init");
    expect(await backup.snapshot("noop")).toBeNull();
  });
});

/**
 * A folder inside the workspace with its own git repo.
 *
 * This is not hypothetical: builds.run points Claude Code at a site folder and
 * one of the first things it does is `git init`. The backup then failed on
 * every scheduled run with "does not have a commit checked out", which meant
 * the safety net for the entire workspace was off and nothing said so.
 */
describe("WorkspaceBackup with a nested repo", GIT_HEAVY, () => {
  let root: string;
  let backup: WorkspaceBackup;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-nested-"));
    backup = new WorkspaceBackup(root);
  });

  afterEach(async () => {
    // The upkeep a snapshot started, done before its repo goes.
    await backup.maintain();
    rmSync(root, { recursive: true, force: true });
  });

  function nestedRepo(rel: string, commit: boolean): string {
    const dir = join(root, rel);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.html"), "<h1>site</h1>");
    execFileSync("git", ["init", "-q"], { cwd: dir });
    if (commit) {
      execFileSync("git", ["add", "-A"], { cwd: dir });
      execFileSync(
        "git",
        [
          "-c",
          "user.name=T",
          "-c",
          "user.email=t@t",
          "commit",
          "-q",
          "-m",
          "init",
        ],
        { cwd: dir },
      );
    }
    return dir;
  }

  it("still backs the workspace up when a site has its own empty repo", async () => {
    await backup.ensureRepo();
    writeFileSync(join(root, "notes.md"), "keep me");
    nestedRepo("projects/site", false);

    const sha = await backup.snapshot("with nested");

    expect(sha).toBeTruthy();
    const files = await backup.tracked();
    expect(files).toContain("notes.md");
  });

  it("does the same when the nested repo has commits", async () => {
    await backup.ensureRepo();
    writeFileSync(join(root, "notes.md"), "keep me");
    nestedRepo("projects/site", true);

    expect(await backup.snapshot("with nested")).toBeTruthy();
    // Committed as a gitlink, the site's own files are not in the backup at
    // all, so it is excluded and its own history is what covers it.
    const files = await backup.tracked();
    expect(files.some((f) => f.startsWith("projects/site"))).toBe(false);
  });

  it("keeps working on the next snapshot too", async () => {
    await backup.ensureRepo();
    nestedRepo("projects/site", false);
    writeFileSync(join(root, "a.md"), "one");
    await backup.snapshot("first");

    writeFileSync(join(root, "b.md"), "two");
    expect(await backup.snapshot("second")).toBeTruthy();
  });

  it("says which folders it is not covering", async () => {
    await backup.ensureRepo();
    nestedRepo("projects/site", false);
    await backup.snapshot("first");
    expect(await backup.excluded()).toEqual(["projects/site"]);
  });
});

describe("unreadableNote", () => {
  it("shows a name as inline code that neither pings nor formats", () => {
    const note = unreadableNote(["<@123> **bold** `tick`.md", "line\nbreak\u0007.md"]);
    expect(note).toBe("backed up all but 2 unreadable: `123 **bold** tick.md`, `linebreak.md`");
    expect(note).not.toMatch(/<@|\n/);
  });

  it("names twenty, counts the rest, and cuts a long name", () => {
    const names = [`${"x".repeat(300)}.md`, ...Array.from({ length: 24 }, (_, i) => `f${i}.md`)];
    const note = unreadableNote(names);
    expect(note).toContain(`\`${"x".repeat(200)}...\``);
    expect(note).toContain("`f18.md`");
    expect(note).not.toContain("`f19.md`");
    expect(note.endsWith(" and 5 more")).toBe(true);
  });
});

/**
 * The repo's upkeep. On the owner's Mac it grew to 5 GB, 4 of it loose
 * objects no commit reached: whole database copies hashed by snapshots that
 * then failed, and nothing ever pruned them.
 */
describe("WorkspaceBackup upkeep", GIT_HEAVY, () => {
  let root: string;
  let clock: number;
  let backup: WorkspaceBackup;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "kos-upkeep-"));
    clock = 1_800_000_000_000;
    backup = new WorkspaceBackup(root, undefined, undefined, () => clock);
  });

  afterEach(async () => {
    await backup.maintain();
    rmSync(root, { recursive: true, force: true });
  });

  /** Objects nothing reaches: no ref, reflog or the index. */
  const unreachable = (): string[] =>
    backupGit(root, ["fsck", "--unreachable"])
      .split("\n")
      // With no commit yet, fsck calls them dangling.
      .filter((l) => /^(unreachable|dangling) /.test(l))
      .map((l) => l.split(" ")[2] ?? "");

  /** Every loose object and pack made two days old, past the prune grace. */
  const age = (): void => {
    const objects = join(root, BACKUP_GIT_DIR, "objects");
    const then = new Date(Date.now() - 2 * MAINTAIN_EVERY_MS);
    for (const dir of readdirSync(objects)) {
      for (const file of readdirSync(join(objects, dir))) utimesSync(join(objects, dir, file), then, then);
    }
  };

  /** A blob written as a killed `git add` leaves one: hashed, never indexed. */
  const orphan = (body: string): string => {
    const file = join(root, ".kos", "orphan");
    writeFileSync(file, body);
    const sha = backupGit(root, ["hash-object", "-w", file]).trim();
    rmSync(file);
    return sha;
  };

  it.skipIf(process.getuid?.() === 0)("backs up past an unreadable file, names it, and keeps the database copy", async () => {
    const ws = Workspace.open(root);
    try {
      const withDb = new WorkspaceBackup(root, undefined, ws.db, () => clock);
      await withDb.ensureRepo();
      ws.db.exec("CREATE TABLE notes (body TEXT)");
      writeFileSync(join(root, "a.md"), "readable");
      writeFileSync(join(root, "locked.md"), "unreadable");
      chmodSync(join(root, "locked.md"), 0o000);
      const taken = await withDb.take("past it");
      chmodSync(join(root, "locked.md"), 0o600);
      expect(taken.sha).toBeTruthy();
      expect(taken.skipped).toEqual(["locked.md"]);
      expect(await withDb.tracked()).toEqual(["a.md", DB_SNAPSHOT]);
      await withDb.maintain();
    } finally {
      ws.close();
    }
  });

  it.skipIf(process.getuid?.() === 0)("names skipped files on a host in another language, and no name a file's own name fakes", async () => {
    await backup.ensureRepo();
    const was = process.env.LC_ALL;
    process.env.LC_ALL = "fr_FR.UTF-8";
    // Its name prints a second "unable to index" line, for a file that is not there.
    const sly = "sly\nerror: unable to index file 'ghost.md'";
    try {
      writeFileSync(join(root, "a.md"), "readable");
      for (const name of ["locked.md", sly]) {
        writeFileSync(join(root, name), "unreadable");
        chmodSync(join(root, name), 0o000);
      }
      const taken = await backup.take("in french");
      expect(taken.sha).toBeTruthy();
      expect(taken.skipped).toEqual(["locked.md"]);
    } finally {
      if (was === undefined) delete process.env.LC_ALL;
      else process.env.LC_ALL = was;
      for (const name of ["locked.md", sly]) chmodSync(join(root, name), 0o600);
    }
  });

  it.skipIf(process.getuid?.() === 0)("restores a file it could not read to its last committed copy", async () => {
    await backup.ensureRepo();
    const file = join(root, "notes.md");
    writeFileSync(file, "v1");
    const s1 = await backup.snapshot("readable");
    writeFileSync(file, "v2");
    chmodSync(file, 0o000);
    const taken = await backup.take("unreadable");
    chmodSync(file, 0o600);
    expect(taken.skipped).toEqual(["notes.md"]);
    expect(backupGit(root, ["show", "HEAD:notes.md"])).toBe("v1");
    await backup.restore(taken.sha ?? s1!);
    expect(readFileSync(file, "utf8")).toBe("v1");
  });

  it("clears an index.lock a killed git left an hour ago, and not a fresh one", async () => {
    await backup.ensureRepo();
    const lock = join(root, BACKUP_GIT_DIR, "index.lock");
    writeFileSync(join(root, "a.md"), "a");
    writeFileSync(lock, "");
    await expect(backup.snapshot("held")).rejects.toThrow(/index\.lock/);
    // Not while a git of its own runs, as the upkeep that failed snapshot started does.
    await backup.maintain();
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    utimesSync(lock, hourAgo, hourAgo);
    expect(await backup.snapshot("cleared")).toBeTruthy();
    expect(existsSync(lock)).toBe(false);
  });

  it("prunes an aborted run's garbage once it is a day old", async () => {
    await backup.ensureRepo();
    writeFileSync(join(root, "a.md"), "kept");
    await backup.snapshot("first");
    await backup.maintain();
    const garbage = orphan("a database copy nobody committed");
    expect(unreachable()).toContain(garbage);
    clock += MAINTAIN_EVERY_MS;
    age();
    expect(await backup.maintain()).toBe(true);
    expect(unreachable()).toEqual([]);
    expect(() => backupGit(root, ["cat-file", "-e", garbage])).toThrow();
  });

  it("keeps garbage younger than a day: a snapshot may be writing it", async () => {
    await backup.ensureRepo();
    clock += MAINTAIN_EVERY_MS;
    const fresh = orphan("being added right now");
    expect(await backup.maintain()).toBe(true);
    expect(unreachable()).toContain(fresh);
  });

  it("never removes what a snapshot, a reflog or the index reaches", async () => {
    await backup.ensureRepo();
    const file = join(root, "data.txt");
    writeFileSync(file, "v1");
    const s1 = await backup.snapshot("first");
    writeFileSync(file, "v2");
    await backup.snapshot("second");
    // Staged, not yet committed: the index reaches it.
    writeFileSync(join(root, "staged.txt"), "staged");
    backupGit(root, ["add", "staged.txt"]);
    const staged = backupGit(root, ["rev-parse", ":staged.txt"]).trim();
    await backup.maintain();
    clock += MAINTAIN_EVERY_MS;
    age();
    expect(await backup.maintain()).toBe(true);
    backupGit(root, ["fsck", "--full", "--strict"]);
    expect(backupGit(root, ["cat-file", "-t", staged]).trim()).toBe("blob");
    expect((await backup.list()).map((s) => s.message)).toEqual(["second", "first"]);
    await backup.restore(s1!);
    expect(readFileSync(file, "utf8")).toBe("v1");
  });

  it("logs a failed run and tries again after an hour, not a day", async () => {
    await backup.ensureRepo();
    clock += MAINTAIN_EVERY_MS;
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      backupGit(root, ["config", "gc.auto", "many"]);
      expect(await backup.maintain()).toBe(false);
      expect(said).toHaveBeenCalledWith(expect.stringMatching(/^\[backup\] upkeep failed: /));
      backupGit(root, ["config", "--unset", "gc.auto"]);
      clock += 60 * 60 * 1000 - 1;
      expect(await backup.maintain()).toBe(false);
      clock += 1;
      expect(await backup.maintain()).toBe(true);
    } finally {
      said.mockRestore();
    }
  });

  it("leaves a new repo alone for an interval: it has nothing to tidy", async () => {
    await backup.ensureRepo();
    expect(await backup.maintain()).toBe(false);
    clock += MAINTAIN_EVERY_MS;
    expect(await backup.maintain()).toBe(true);
  });

  it("treats a stamp from a clock since set back as stale", async () => {
    await backup.ensureRepo();
    clock += MAINTAIN_EVERY_MS;
    expect(await backup.maintain()).toBe(true);
    clock -= 30 * MAINTAIN_EVERY_MS;
    expect(await backup.maintain()).toBe(true);
    expect(await backup.maintain()).toBe(false);
  });

  it("runs after a snapshot at most once per interval", async () => {
    await backup.ensureRepo();
    clock += MAINTAIN_EVERY_MS;
    writeFileSync(join(root, "a.md"), "a");
    await backup.snapshot("first");
    // The snapshot started it; this joins that run.
    expect(await backup.maintain()).toBe(true);
    writeFileSync(join(root, "a.md"), "b");
    await backup.snapshot("second");
    expect(await backup.maintain()).toBe(false);
    clock += MAINTAIN_EVERY_MS - 1;
    expect(await backup.maintain()).toBe(false);
    clock += 1;
    expect(await backup.maintain()).toBe(true);
  });
});
