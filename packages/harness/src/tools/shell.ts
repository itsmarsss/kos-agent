import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { FULL_ACCESS } from "@kos/shared";

import { approvedAs, guestOrigin, HELD_STOPPED, turnStop, turnTaint, underAuto } from "../kernel/caller.js";
import { MAINTENANCE } from "../kernel/caretaker.js";
import { foldName, RESERVED } from "../kernel/files.js";
import { BACKUP_GIT_DIR, DB_SNAPSHOT } from "../ops/backup.js";
import type { KosModule, ModuleContext } from "../modules/loader.js";
import { requireServices } from "../modules/loader.js";
import { CONTAINED_BEYOND_AUTO, destructiveCommand } from "../risk/beyondauto.js";
import { keepingIgnored, withoutExtDiff } from "../risk/readers.js";
import { readOnlyLine } from "../risk/readonly.js";
import { shellBeyondAuto } from "../risk/shellauto.js";
import { tooLong } from "../risk/shellwords.js";
import { runCaptured, stopOf, type CapturedRun } from "../sandbox/capture.js";
import { childEnv } from "../sandbox/env.js";
import { GIT_CONTROL_WRITES, GIT_INFO_ATTRIBUTES, gitGlobalConfig, gitHeldOn, gitHoldEnv } from "../sandbox/githold.js";
import { containerWall, isContained, jailedCommand, kosSecretFiles, ownJailHolds, readyJail, shutHomes, type JailOptions } from "../sandbox/jail.js";
import { outsideScratch } from "./files.js";
import { homeDirs, INTO_ANOTHER, placeFor, reachOutside, writeScope } from "./home.js";
import { shellPlace } from "./shellplace.js";

/**
 * shell.run: a command, in the workspace, jailed.
 *
 * The one tool the spec calls optional and risky by floor. It runs where
 * the other tools can reach and nowhere else: the working directory is
 * resolved through the path jail, the environment is the allow-list every
 * child gets with HOME pointed at the workspace, and the process itself is
 * confined by the platform's sandbox (see sandbox/jail.ts). It asks every
 * time, or runs under a permission the owner remembered for that program.
 */

export interface ShellModuleOptions {
  /** Longest a command may run, in seconds. */
  timeoutSeconds?: number;
  /** Longest stdout or stderr kept, in characters. */
  maxOutput?: number;
  /** The host runs in the container, which is the jail: whether it does by default. */
  contained?: boolean;
  /** The machine it runs on, by default this one. */
  platform?: NodeJS.Platform;
}

export const SHELL_TIMEOUT_SECONDS = 120;
export const SHELL_MAX_OUTPUT = 20_000;

/** The workspace database named on a command line: the shell's road around the sql fence. */
export function namesDatabase(command: string): boolean {
  return /kos\.(snapshot\.)?sqlite/i.test(foldName(command));
}

/**
 * KOS's database, its journals and the snapshot's copy of it, and the backup
 * repo whose objects hold every older copy: what a command run for anyone
 * but Maintenance cannot read at all.
 */
const DATABASE_FILES = ["kos.sqlite", "kos.sqlite-wal", "kos.sqlite-shm", DB_SNAPSHOT, `${DB_SNAPSHOT}.part`, BACKUP_GIT_DIR];

/**
 * Whether the jail keeps the database from what this call runs, so no row
 * can change by it: any Python run, and any command but Maintenance's own
 * and one let reach sockets outside, which may start a program (Docker's)
 * that no jail of KOS's holds.
 */
export function databaseKeptFrom(tool: string, input: Record<string, unknown>, maintenance: boolean, holds: () => boolean = ownJailHolds): boolean {
  if (tool === "python.run") return holds();
  return tool === "shell.run" && !maintenance && !outside(input) && holds();
}

/** Said to a chat that reached for the database with the shell, instead of asking the owner. */
export const DATABASE_REFUSED =
  "kos.sqlite is KOS's own database, not a file for the shell to open. What it holds is read through the tools for the job: " +
  "cron.list for jobs, chats.list and chats.read for chats, tasks.list, blobs.list, memory.recall for what KOS knows, discord.threads for threads; " +
  "your project's own tables through sql.";

/**
 * One of the harness's settings named at the workspace root on a command
 * line. Only a courtesy, so the chat is told why rather than shown a denied
 * write: the sandbox is what keeps these files unwritten, however a command
 * names them.
 */
export function namesHarnessConfig(command: string): boolean {
  return /(^|[\s;&|<>()'"`=])(\.\/)?(mcp|profile|daemon)\.json\b/i.test(foldName(command));
}

/** Said to a chat that reached for the harness's settings with the shell. */
export const CONFIG_REFUSED =
  "mcp.json, profile.json and daemon.json are KOS's own settings, which no tool reads or writes. The owner changes them from the dashboard or the kos command.";

/**
 * What a command in the container may not name, until its tools run as a
 * user of their own: /proc, whose environ files hold the env the container
 * was started with (provider keys, the vault key, the dashboard token), and
 * KOS's own home, its keys and the vault, which the one user shares.
 */
export function namesContainerSecret(command: string, secrets: readonly string[] = [...shutHomes(), ...kosSecretFiles()]): boolean {
  const folded = foldName(command);
  const named = (path: string): boolean => new RegExp(`(^|[^\\w.-])${escapeRegex(foldName(path.replace(/\/+$/, "")))}(?![\\w.-])`).test(folded);
  return ["/proc", ...secrets].some(named);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Said to a chat whose command in the container named /proc, KOS's home or the vault. */
export const CONTAINER_SECRET_REFUSED =
  "In the container a command does not read /proc, KOS's home folder or the secrets vault: they hold the keys KOS was started with. Work in the workspace.";

/** The workspace's own top-level entries no command may write; .kos stays writable, as the shell's TMPDIR is inside it. */
const UNWRITTEN = [...RESERVED].filter((name) => name !== ".kos");

/** One of the workspace's own entries as a jail's readOnly names it: a folder with a trailing slash. */
function ownEntry(root: string, name: string): string {
  return name === "locks" ? `${join(root, name)}/` : join(root, name);
}

export type ShellResult = CapturedRun;

/** Asked for by name to let a project's or a blob's command write past its own folder. */
export const WIDE_WRITES = "workspace";

/** True when the call asks to write anywhere in the workspace. */
function wide(input: Record<string, unknown>): boolean {
  return input["writes"] === WIDE_WRITES;
}

/** Asked for by name to let a command reach unix sockets outside the workspace. */
export const OUTSIDE_SOCKETS = "outside";
/** What the owner is told such a command can do. */
export const SOCKETS_REACH = `can reach Docker and other programs outside the sandbox, ${FULL_ACCESS} to this Mac`;
export const SOCKETS_TAINTED = `sockets: "${OUTSIDE_SOCKETS}" is refused in a turn that has read text the owner did not write: ask the owner to run it in a terminal, or in a new message of theirs that reads nothing from outside`;
export const SOCKETS_NOWHERE = `sockets: "${OUTSIDE_SOCKETS}" is only for KOS on a Mac: here no program outside is in a command's reach`;
/** What a command refused such a socket is told; the option only where it would not be refused. */
export const SOCKETS_SHUT = "The sandbox refused a unix socket outside the workspace (Docker's, tmux's, ssh-agent's, Postgres's in /tmp). A local Postgres answers without it: set PGHOST=127.0.0.1.";
export const SOCKETS_HINT = `${SOCKETS_SHUT} For the rest, if the task needs it, call again with sockets: "${OUTSIDE_SOCKETS}"; the owner is asked, as it is ${FULL_ACCESS}.`;

/** True when the call asks for sockets outside the workspace. */
function outside(input: Record<string, unknown>): boolean {
  return input["sockets"] === OUTSIDE_SOCKETS;
}

/** Whether a program's words say the sandbox refused it a unix socket: a connect not permitted, to a path rather than a host. */
export function refusedSocket(said: string): boolean {
  return said.split("\n").some((line) => /connect|socket/i.test(line) && /operation not permitted|\bEPERM\b/i.test(line) && /(?:^|[\s"'(=]|unix:\/\/)\/[^\s"')]+/.test(line));
}

/** Whether what a command said reads as the network, a hook or git's settings refused to it: a guess, which only ever sends its next ask to the card. */
export function heldBack(said: string): boolean {
  return /could not resolve|name or service not known|nodename nor servname|temporary failure in name resolution|getaddrinfo|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|network is unreachable|(?:failed|unable) to (?:connect|access)|connection refused|could not lock config|operation not permitted|permission denied|read-only file system|\bEPERM\b|\bEACCES\b/i.test(said);
}

/** What a command at the root is told when the container's sandbox refused it a name at the workspace's top. */
export const TOP_REFUSED =
  "In the container a command makes, renames and removes nothing at the workspace's own top, nor writes the dot-files and node_modules there: KOS's own files are beside them. For a new folder there, make it with files.mkdir, then run in it (git clone <url> <folder> takes an empty one). Change, move or remove what is there with files.edit, files.mv and files.rm. npm, pnpm and git over the top's own files do not work there: use a folder.";

/** Whether a program's words say it was refused a file, as Landlock refuses one. */
export function refusedAtTop(said: string): boolean {
  return /permission denied|\bEACCES\b/i.test(said);
}

/** What Maintenance is told when SQLite could not open the live database, which it writes beside even to read. */
export const DATABASE_READ_ONLY = "No command writes kos.sqlite in the container, so SQLite cannot open it live, and a cp of it can be torn. Read and repair it with the sql tool. For a whole copy open kos.snapshot.sqlite, made by KOS at its last backup.";

/** What a command at the root is told of what the sandbox refused it, by its own words. */
export function topHint(said: string): string | undefined {
  if (/readonly database|unable to open database/i.test(said)) return DATABASE_READ_ONLY;
  return refusedAtTop(said) ? TOP_REFUSED : undefined;
}

/**
 * Where a project's or a blob's command keeps its tools' caches: its home's
 * own cache folder. HOME is the workspace root, which such a command may not
 * write, so pip, npm, Go, Cargo and anything that follows XDG would fail to
 * cache or install for the user; and a cache is code the next run loads, so
 * none is shared with another home.
 *
 * Homebrew's and Debian's Python turn every pip install away (PEP 668) lest
 * it change their own packages; the jail lets this one write no folder of
 * theirs, so pip may go on, and a plain install it cannot make there goes to
 * the user base here. Not PIP_USER, which a virtual environment's pip refuses.
 */
export function cacheEnv(cache: string): Record<string, string> {
  return {
    ...writtenCaches(cache),
    XDG_CACHE_HOME: cache,
    PYTHONUSERBASE: join(cache, "python"),
    PIP_BREAK_SYSTEM_PACKAGES: "1",
    GOMODCACHE: join(cache, "go", "mod"),
    CARGO_HOME: join(cache, "cargo"),
  };
}

/**
 * The caches a tool must write to work, and loses nothing by finding empty:
 * all that a line Auto runs at the root is given. An approved run there
 * installs in HOME, and Auto, with no network, must find it: Python's user
 * folder, Go's and Cargo's, and XDG's cache, where corepack keeps pnpm.
 */
const writtenCaches = (cache: string): Record<string, string> => ({ npm_config_cache: join(cache, "npm"), PIP_CACHE_DIR: join(cache, "pip"), GOCACHE: join(cache, "go", "build") });

/**
 * What a command Landlock holds is given besides, for what worked before it
 * did: pnpm keeps its locks in /tmp unless told a runtime folder, and uvx's
 * tools and pnpm's store go to ~/.local, which a project's may not write.
 */
function landlockEnv(tmp: string, cache: string | undefined): Record<string, string> {
  const wall = containerWall()?.holds;
  if (wall === undefined || wall === "none") return {};
  return { XDG_RUNTIME_DIR: tmp, ...(cache ? { XDG_DATA_HOME: join(cache, "share"), XDG_STATE_HOME: join(cache, "state") } : {}) };
}

/**
 * What a read-only run may not read although it is in the workspace: KOS's
 * own state and settings, and a .env the host may have been started beside.
 */
const UNREAD = [...RESERVED, ".env"];

/**
 * The jail of a line a chat's Auto let run. It writes where an approved run
 * of its home would, and no further: none of KOS's own state but its temp
 * and caches, no .env, no repository's config or hooks and no git global
 * config, where a planted program would run on the owner's next approved
 * git command, and no other name kept at the workspace's top. It reads none of KOS's settings or a .env, reaches this
 * machine's loopback and nothing past it, and is sealed: no app opened, no
 * other process signalled, no preference written.
 */
function autoJail(root: string, writes: string[] | undefined, hidden: string[] | undefined): JailOptions {
  const kos = join(root, ".kos");
  return {
    workspaceRoot: root,
    ...(writes ? { writes } : {}),
    hidden: [...UNREAD.filter((name) => name !== ".kos").map((name) => join(root, name)), ...(hidden ?? [])],
    readOnly: [...UNWRITTEN.map((name) => ownEntry(root, name)), `${kos}/`, join(root, ".env"), ...gitGlobalConfig(root)],
    keptTop: true,
    writableWithin: [join(kos, "tmp"), join(kos, "cache")],
    unwritable: GIT_CONTROL_WRITES,
    unreadable: [GIT_INFO_ATTRIBUTES],
    network: "local",
    sealed: true,
  };
}

export async function runShell(
  command: string,
  opts: {
    workspaceRoot: string;
    cwd: string;
    timeoutMs: number;
    maxOutput: number;
    signal?: AbortSignal;
    /**
     * True for a line judged read-only, which runs without asking. The
     * judgement is a string's, so the run is made one that cannot matter
     * if it is wrong: no writes but its own temp folder, no network, none
     * of KOS's own files, git with no hooks or transport. A run the owner
     * approved writes the workspace, or only the folders in writes.
     */
    readOnlyRun?: boolean;
    /** Where an approved run may write: a project's or a blob's own folders; the whole workspace when absent. */
    writes?: string[];
    /** True for an approved run the owner let reach sockets outside the workspace. */
    outsideSockets?: boolean;
    /** Paths no run may read, read-only or approved. */
    hidden?: string[];
    /** A home's own temp and caches, in place of the workspace's shared temp. */
    dirs?: { tmp: string; cache: string };
    /** With no dirs of its own, where only the caches it must write go. */
    cache?: string;
    /**
     * True for a line a chat's Auto let run unasked. It writes as an
     * approved run does (Auto must be able to build), but the jail, not the
     * list of programs, is the boundary: this machine's network only, git
     * held as for a read-only run, and no reach past the sandbox (sealed).
     */
    auto?: boolean;
  },
): Promise<ShellResult> {
  // A home's own temp and caches, or the workspace's shared temp at the root; a read-only run's fresh temp inside it.
  const shared = opts.dirs?.tmp ?? join(opts.workspaceRoot, ".kos", "tmp");
  for (const dir of [shared, opts.dirs?.cache ?? opts.cache]) if (dir) mkdirSync(dir, { recursive: true });
  await readyJail();
  const tmp = opts.readOnlyRun ? mkdtempSync(join(shared, "read-")) : shared;
  const jail: JailOptions = opts.readOnlyRun
    ? {
        workspaceRoot: opts.workspaceRoot,
        writes: [tmp],
        hidden: [...UNREAD.map((name) => join(opts.workspaceRoot, name)), ...(opts.hidden ?? [])],
        unreadable: [GIT_INFO_ATTRIBUTES],
        network: false,
        sealed: true,
      }
    : opts.auto
      ? autoJail(opts.workspaceRoot, opts.writes, opts.hidden)
      : {
          workspaceRoot: opts.workspaceRoot,
          readOnly: UNWRITTEN.map((name) => ownEntry(opts.workspaceRoot, name)),
          ...(opts.writes ? { writes: opts.writes } : {}),
          ...(opts.outsideSockets ? { outsideSockets: true } : {}),
          ...(opts.hidden ? { hidden: opts.hidden } : {}),
        };
  // A read-only run writes no cache; an approved one keeps its home's own.
  const extra: Record<string, string> = opts.readOnlyRun ? { NPM_CONFIG_UPDATE_NOTIFIER: "false" } : { ...(opts.dirs ? cacheEnv(opts.dirs.cache) : opts.cache ? writtenCaches(opts.cache) : {}), ...landlockEnv(tmp, opts.dirs?.cache) };
  try {
    return await runCaptured(jailedCommand(command, { ...jail, landlock: true }), {
      cwd: opts.cwd,
      // Git's program-naming settings pinned (fsmonitor, pager, editors, gpg,
      // attributes); hooks and transport too for a run nobody approved, read-only or Auto's.
      env: gitHoldEnv(childEnv({ home: opts.workspaceRoot, tmp }, extra), { readOnly: opts.readOnlyRun === true || opts.auto === true }),
      timeoutMs: opts.timeoutMs,
      maxOutput: opts.maxOutput,
      ...stopOf(opts.signal),
    });
  } finally {
    if (opts.readOnlyRun) rmSync(tmp, { recursive: true, force: true });
  }
}

export function createShellModule(options: ShellModuleOptions = {}): KosModule {
  const timeoutSeconds = options.timeoutSeconds ?? SHELL_TIMEOUT_SECONDS;
  const maxOutput = options.maxOutput ?? SHELL_MAX_OUTPUT;
  const contained = options.contained ?? isContained();
  const wall = containerWall(contained)?.holds;
  const walled = wall !== undefined && wall !== "none";
  const onMac = !contained && (options.platform ?? process.platform) === "darwin";
  return {
    manifest: {
      name: "shell",
      version: "1.0.0",
      provides: [{ kind: "tool", name: "shell.run", version: "1.0.0" }],
      riskTier: "risky",
    },
    activate(ctx: ModuleContext) {
      const ws = requireServices(ctx).workspace;
      const cwdReach = reachOutside(ws, ctx, (input) => [input["cwd"]]);
      // A git line is a read only where the git a child finds can be held.
      const readOnly = (command: string): string | undefined => readOnlyLine(command, { gitHeld: gitHeldOn(childEnv({ home: ws.root }).PATH ?? "") });
      // What a chat's Auto runs unasked: only a line of reading and building programs (risk/shellauto.ts).
      // A line that destroys work says so first, as the reason the owner reads.
      const lineBeyond = (input: Record<string, unknown>): string | false => {
        const command = typeof input["command"] === "string" ? input["command"] : "";
        if (tooLong(command)) return outside(input) ? SOCKETS_REACH : "a line too long to judge";
        const asked = typeof input["cwd"] === "string" && input["cwd"].trim() ? input["cwd"].trim() : ".";
        // Where the line runs, from the workspace root, placed as the run places it: from the turn's home.
        let cwd: string;
        try {
          cwd = placeFor(ws, ctx, asked).rel || ".";
        } catch {
          return outside(input) ? SOCKETS_REACH : "runs in a folder the jail refuses";
        }
        const place = shellPlace(ws.root, cwd);
        // A target as the line names it, from the root: ~ and $HOME are the root, the child's home.
        const fromRoot = (path: string): string => {
          const home = /^(?:~|\$HOME|\$\{HOME\})(?:\/(.*))?$/.exec(path);
          return home ? home[1] || "." : join(cwd, path);
        };
        const own = destructiveCommand(command, (path) => place.file(fromRoot(path)), (path) => !outsideScratch(fromRoot(path))) || shellBeyondAuto(command, place.file, cwd, place.folder, place.leads);
        // Both are said: what it destroys, and what it reaches.
        return outside(input) ? [own, SOCKETS_REACH].filter(Boolean).join(", ") : own;
      };
      // In the container no line is Auto's, and one that does more says that first.
      const beyondAuto = (input: Record<string, unknown>): string | false => lineBeyond(input) || (contained && CONTAINED_BEYOND_AUTO);
      ctx.registerTool(
        {
          name: "shell.run",
          description:
            "Run a shell command inside the workspace: git, pnpm, a build, a program. It cannot see the owner's home directory or write outside the workspace. Prefer the files, search and sql tools when one does the job, and python.run for a calculation or a short Python script, which runs at once without asking; use this for programs. " +
            (contained
              ? "Every command asks the owner first, even one that only reads. "
              : "A command line that only reads (ls, cat, grep, find, git status/log/diff, and the like, joined by pipes or &&) runs without asking, offline and unable to write; anything that writes, runs code or reaches the network asks the owner first. ") +
            "To see a project's packages, read package.json with files.read; pnpm and yarn ask. Output is capped; long runs time out. " +
            (walled ? "It has no /tmp and no terminal here: write temporary files in $TMPDIR. At the workspace's own top it changes the files and folders that are there but makes, renames and removes none: make a new folder with files.mkdir first, then clone, install or build in it; files.edit, files.mv and files.rm do the rest. " : "") +
            (wall === "none" || wall === "part" ? "" : "A program an earlier command left running is out of reach: the owner stops it, in a terminal. ") +
            `In a project's or a blob's chat it writes only in your own folder and scratch/; writes: "${WIDE_WRITES}" lets it write anywhere in the workspace, which the owner is asked for by name. ` +
            (onMac ? `It reaches no unix socket outside the workspace, so no docker, tmux or ssh-agent, but with sockets: "${OUTSIDE_SOCKETS}", which the owner is asked for every time. ` : "") +
            "kos.sqlite, KOS's own database, is refused here, not asked about: jobs, chats, tasks, blobs and memory are read through cron.list, chats.list, tasks.list, blobs.list and memory.recall.",
          inputSchema: {
            type: "object",
            properties: {
              command: { type: "string", description: "the command line, run by /bin/sh" },
              cwd: {
                type: "string",
                description: "directory to run in: your own folder by default (your project's, or the workspace at the root), and a relative one inside it; workspace:<path> is from the workspace root. ~ is the workspace root.",
              },
              timeout: { type: "number", description: `seconds before it is killed (default ${timeoutSeconds})` },
              writes: { type: "string", enum: [WIDE_WRITES], description: "only to write outside your own folder and scratch/: asks the owner for the whole workspace" },
              ...(onMac ? { sockets: { type: "string", enum: [OUTSIDE_SOCKETS], description: "only for a command that needs Docker or another program's unix socket: asks the owner every time" } } : {}),
            },
            required: ["command"],
          },
        },
        async (input) => {
          const command = typeof input["command"] === "string" ? input["command"].trim() : "";
          if (!command) throw new Error("command is required");
          const asked = typeof input["cwd"] === "string" && input["cwd"].trim() ? input["cwd"].trim() : undefined;
          const cwd = placeFor(ws, ctx, asked ?? ".").abs;
          // The turn's own folder is made if the project has written nothing yet; a folder asked for must be there.
          if (asked === undefined) mkdirSync(cwd, { recursive: true });
          const seconds = typeof input["timeout"] === "number" && input["timeout"] > 0 ? Math.min(input["timeout"], 3600) : timeoutSeconds;
          // A project's or a blob's command writes in its own folders unless the owner allowed the whole workspace by name.
          const narrowed = writeScope(ws, ctx);
          const writes = wide(input) ? undefined : narrowed;
          // A project's or a blob's own temp and caches, even when it may write the whole workspace.
          // So has one at the root where Landlock holds it, as HOME is the top it may not write.
          await readyJail({ contained });
          const landlocked = containerWall(contained)?.holds;
          const dirs = narrowed || (landlocked && landlocked !== "none") ? homeDirs(ws, ctx) : undefined;
          for (const dir of writes ?? []) mkdirSync(dir, { recursive: true });
          // The database is unreadable to every command but Maintenance's own, whatever spelling or glob names it.
          const repairs = ctx.services?.callerProject?.() === MAINTENANCE.slug && guestOrigin() === undefined;
          const hidden = repairs ? undefined : DATABASE_FILES.map((name) => join(ws.root, name));
          // A line judged read-only ran unasked, so it runs where the judgement cannot matter, as the line that judgement gives.
          const line = outside(input) ? undefined : readOnly(command);
          // A yes given off its card was for the line as judged then: a file may have come to be there while this waited its turn.
          const offCard = underAuto.getStore() === true && approvedAs.getStore() !== undefined;
          const beyond = offCard && line === undefined && beyondAuto(input);
          if (beyond) throw new Error(`Not run: ${beyond}. The yes was given off its card and does not cover that. Call it again: the owner is asked, on the card.`);
          const auto = line === undefined && underAuto.getStore() === true;
          const result = await runShell(line ?? (auto ? keepingIgnored(withoutExtDiff(command)) : command), { workspaceRoot: ws.root, cwd, timeoutMs: seconds * 1000, maxOutput, readOnlyRun: line !== undefined, ...stopOf(turnStop.getStore()), ...(auto ? { auto } : {}), ...(writes ? { writes } : {}), ...(outside(input) ? { outsideSockets: true } : {}), ...(hidden ? { hidden } : {}), ...(dirs ? { dirs } : auto ? { cache: homeDirs(ws, ctx).cache } : {}) });
          const said = `${result.stderr}\n${result.stdout}`;
          const failed = result.exitCode !== 0;
          const socket = onMac && !outside(input) && failed && refusedSocket(said) ? (turnTaint()?.tainted ? SOCKETS_SHUT : SOCKETS_HINT) : undefined;
          const hint = socket ?? (landlocked && landlocked !== "none" && !writes && line === undefined && failed ? topHint(said) : undefined);
          // A yes given off its card ran it as Auto runs one: told so where that may be what stopped it.
          const held = failed && line === undefined && offCard && heldBack(said) ? HELD_STOPPED : undefined;
          return JSON.stringify({ ...result, ...(held ? { held } : {}), ...(hint ? { hint } : {}) });
        },
        // Risky by floor, as the spec says; a line that provably only reads
        // runs as safe, since asking for every ls teaches the owner to say yes.
        // A line that opens KOS's own database is refused outright, as the
        // sql tool refuses those tables: asked, the owner said yes to a read
        // of the crons table twice in a day, each time to a chat that had
        // cron.list. Maintenance, which repairs KOS, may, and asks as for any
        // command that writes, unless a guest's words started the work.
        {
          floor: "risky",
          // In a container whose kernel has no Landlock a project's command is not held to its folder, and the card says so.
          why: () => (containerWall(contained)?.holds === "none" && writeScope(ws, ctx) ? "a command that may write anywhere in the workspace: only the container holds it" : "a command that may write"),
          // In the container a read-only line asks as any line does, whatever Landlock holds there.
          relax: (input) => !contained && !outside(input) && typeof input["command"] === "string" && readOnly(input["command"]) !== undefined,
          // Writing the whole workspace is its own ask, beyond Auto; run somewhere outside the turn's own folder, the card says where.
          reach: (input) => {
            const written = wide(input) && writeScope(ws, ctx) ? { why: "may write anywhere in the workspace", beyondAuto: INTO_ANOTHER } : cwdReach(input);
            return outside(input) ? { why: [written && written.why, SOCKETS_REACH].filter(Boolean).join(", "), beyondAuto: SOCKETS_REACH } : written;
          },
          // Full access in all but name is the owner's to give each time: no saved, learned or Auto yes covers it.
          held: (input) => outside(input) && SOCKETS_REACH,
          fullAccess: outside,
          beyondAuto,
          refuse: (input) => {
            if (outside(input) && !onMac) return SOCKETS_NOWHERE;
            if (outside(input) && turnTaint()?.tainted) return SOCKETS_TAINTED;
            if (typeof input["command"] !== "string") return false;
            if (namesHarnessConfig(input["command"])) return CONFIG_REFUSED;
            if (contained && namesContainerSecret(input["command"])) return CONTAINER_SECRET_REFUSED;
            return namesDatabase(input["command"]) && (ctx.services?.callerProject?.() !== MAINTENANCE.slug || guestOrigin() !== undefined) ? DATABASE_REFUSED : false;
          },
        },
      );
    },
  };
}
