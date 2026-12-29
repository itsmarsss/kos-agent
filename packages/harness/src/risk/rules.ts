import { foldName } from "../kernel/files.js";
import type { Place } from "./argv.js";
import { destructiveCommand } from "./beyondauto.js";
import { READERS } from "./readers.js";
import { shellBeyondAuto } from "./shellauto.js";
import { callsOf, hasVariable } from "./shellwords.js";
import type { Escalation } from "./tiers.js";
import { WORKERS } from "./workers.js";

/**
 * Reusable argument-escalation rules. Tools attach these so a safe-floor tool
 * (e.g. sql, http.fetch, files) escalates to risky when its arguments cross a
 * line the spec calls out: a write to a sensitive table, a fetch to a
 * non-allowlisted domain, a path outside the scratch area.
 */

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const SQL_WRITE_RE =
  /\b(insert|update|delete|drop|alter|create|replace|truncate)\b/i;

/** True if the SQL is a write/DDL statement rather than a pure read. */
export function isSqlWrite(sql: string): boolean {
  return SQL_WRITE_RE.test(sql);
}

const SQL_DESTRUCTIVE_RE = /\b(update|delete|replace|truncate|drop|alter)\b/i;

/**
 * True if the SQL changes or removes what is there. An INSERT only adds a
 * row to a table of the owner's own, so it runs; an UPDATE overwrites and a
 * DELETE removes, so those ask.
 */
export function isSqlDestructive(sql: string): boolean {
  return SQL_DESTRUCTIVE_RE.test(sql);
}

/** Escalate a sql write that touches any table flagged sensitive. */
export function sqlWriteEscalation(sensitiveTables: string[]): Escalation {
  const patterns = sensitiveTables.map(
    (t) => new RegExp(`\\b${escapeRegex(t)}\\b`, "i"),
  );
  return (input) => {
    const sql = typeof input.sql === "string" ? input.sql : "";
    if (!isSqlWrite(sql)) return false;
    return patterns.some((re) => re.test(sql));
  };
}

export function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

/** Escalate an http fetch to a host not on the allowlist (or unparseable). */
export function domainAllowlistEscalation(allowed: string[]): Escalation {
  const set = new Set(allowed.map((d) => d.toLowerCase()));
  return (input) => {
    const url = typeof input.url === "string" ? input.url : "";
    const host = hostOf(url);
    if (host === undefined) return true;
    return !set.has(host);
  };
}

/**
 * Migrate ops that only add to a project's own namespaced schema. They destroy
 * no existing data and no existing identifier, and the timed git snapshots
 * already cover undo, so they run at the safe floor. Every other op (drop,
 * rename) loses data or breaks references that queries and page specs hold, so
 * it stays risky. The migrator namespaces every table to the project slug, so
 * an additive op cannot reach another project's tables.
 */
const ADDITIVE_MIGRATE_OPS = new Set([
  "create_table",
  "add_column",
  "create_index",
]);

/**
 * True only for a changeSpec positively identified as an additive op. Anything
 * malformed, missing, or unrecognized is not additive, so new ops added to
 * ChangeSpec are risky until classified here on purpose.
 */
export function isAdditiveMigration(spec: unknown): boolean {
  if (typeof spec !== "object" || spec === null || Array.isArray(spec)) {
    return false;
  }
  const op = (spec as { op?: unknown }).op;
  return typeof op === "string" && ADDITIVE_MIGRATE_OPS.has(op);
}

/** Escalate a migrate whose spec is not a known additive schema change. */
export const migrationEscalation: Escalation = (input) =>
  !isAdditiveMigration(input.spec);

function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

/** Escalate a file path that leaves the scratch prefix or traverses upward. */
export function pathOutsideScratchEscalation(scratchPrefix: string): Escalation {
  const prefix = normalizeSlashes(scratchPrefix);
  return (input) => {
    const path = typeof input.path === "string" ? input.path : "";
    if (path === "") return true;
    if (path.split(/[/\\]/).includes("..")) return true;
    const normalized = normalizeSlashes(path);
    return normalized !== prefix && !normalized.startsWith(`${prefix}/`);
  };
}

/**
 * The tables a write statement touches, lower-cased, in order of appearance.
 *
 * Used to name the scope of a remembered permission: "sql writes to this
 * table" is a thing an owner can mean, "sql writes" is not. Deliberately
 * simple: the statement shapes the agent produces are INSERT INTO t, UPDATE
 * t, DELETE FROM t, and the DDL forms. A statement this cannot read yields
 * no tables, and a rule with no table never matches it.
 */
export function writtenTables(sql: string): string[] {
  const out: string[] = [];
  const re = /\b(?:insert\s+into|update|delete\s+from|alter\s+table|drop\s+table(?:\s+if\s+exists)?|create\s+table(?:\s+if\s+not\s+exists)?|truncate(?:\s+table)?|replace\s+into)\s+[`"\[]?([a-z_][a-z0-9_]*)/gi;
  for (const m of sql.matchAll(re)) {
    const t = m[1]!.toLowerCase();
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

/** Programs that run another, or code given on the line: a yes to one by its name would be a yes to anything. */
const RUNS_ANOTHER = new Set(
  `env sudo doas su runuser xargs parallel sh bash dash zsh ksh csh tcsh fish ash busybox toybox nohup time gtime timeout gtimeout nice ionice setsid stdbuf script expect watch entr flock taskset chrt
  setarch linux32 linux64 chroot unshare nsenter strace ltrace gdb lldb caffeinate xcrun open osascript launchctl systemd-run crontab at batch screen tmux exec eval command builtin source trap coproc
  npx pnpx bunx uvx pipx uv poetry pipenv bundle direnv mise asdf nix docker podman kubectl ssh ruby perl php lua deno bun tclsh rscript irb awk gawk mawk nawk ed ex vi vim nvim emacs sqlite3`.split(/\s+/),
);

/** Programs that remove, write over or send whatever they are given: the owner decides each one. */
const LOSES_OR_SENDS = new Set(
  `rm rmdir unlink shred srm trash truncate dd ln install ditto patch split csplit tar cpio zip unzip gzip gunzip bzip2 bunzip2 xz unxz zstd unzstd 7z
  curl wget http https xh scp sftp ftp rsync rclone nc ncat netcat telnet socat mail mailx sendmail msmtp mutt gh glab aws gcloud az vercel netlify fly flyctl heroku wrangler firebase doctl twine`.split(/\s+/),
);

/** The names a program is known by here: a Mac's disk takes any case, and python3.12 is python. */
const namesOf = (program: string): string[] => {
  const name = foldName(program);
  return [name, name.replace(/-?\d+(\.\d+)*$/, "")];
};

/** Whether a yes to a program may be kept by its name at all: a plain word, not a path to whatever was put there. */
export function rememberable(program: string): boolean {
  return /^\w[\w.+-]*$/.test(program) && !namesOf(program).some((name) => RUNS_ANOTHER.has(name) || LOSES_OR_SENDS.has(name));
}

/** With no workspace to look in, every name a line writes is taken to be there. */
const ALL_THERE: Place = { file: () => true, folder: () => true, cwd: "." };

/**
 * The program a remembered yes would name for this line, or undefined where
 * none covers it: more than one command, one that cannot be surely read
 * (shellwords.ts), a redirect to anything but /dev/null, an assignment, a
 * program that may not be kept, or a line that deletes, writes over what is
 * there or sends. A program Auto knows is covered as far as Auto can tell it
 * harmless, or as reading from the network and sending nothing; one it does
 * not know, with whatever plain words follow it.
 */
export function programOf(command: string, place: Place = ALL_THERE): string | undefined {
  const calls = callsOf(command);
  if (typeof calls === "string" || calls.length !== 1) return undefined;
  const { words, redirects } = calls[0]!;
  const [program = "", ...args] = words;
  if (!rememberable(program) || args.some(hasVariable) || redirects.some(({ target }) => target !== "/dev/null")) return undefined;
  if (destructiveCommand(command, place.file, () => false)) return undefined;
  const known = namesOf(program).some((name) => Object.hasOwn(READERS, name) || Object.hasOwn(WORKERS, name));
  return known && shellBeyondAuto(command, place.file, place.cwd, place.folder, true) ? undefined : program;
}
