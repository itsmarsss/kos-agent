import { foldName } from "../kernel/files.js";
import { keptAtTop } from "../sandbox/topkept.js";
import type { Place } from "./argv.js";
import { destructiveCommand } from "./beyondauto.js";
import { READERS } from "./readers.js";
import { namesProtected, pathArgs } from "./readonly.js";
import { shellBeyondAuto } from "./shellauto.js";
import { callsOf, hasVariable, shown, varies } from "./shellwords.js";
import type { Escalation } from "./tiers.js";
import { rootPath, WORKERS } from "./workers.js";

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

/**
 * Programs Auto does not know that a yes may still be kept for: everyday
 * checkers, formatters, test runners and PDF readers. A list of what may be
 * kept, never of what may not: one that runs another (env, sh, npx, fd),
 * deletes or sends by its nature, runs what its line names (pylint, mypy,
 * sips) or opens an address (ffmpeg, tesseract) asks by not being here.
 */
const EVERYDAY = new Set("eslint prettier biome vitest jest ruff black isort gofmt rustfmt shellcheck pdftotext pdftoppm pdfinfo".split(" "));

/** Whether Auto knows the program, by that name and no other spelling of it. */
const known = (program: string): boolean => Object.hasOwn(READERS, program) || Object.hasOwn(WORKERS, program);

/** Whether a yes to a program may be kept by its name at all. */
export const rememberable = (program: string): boolean => known(program) || EVERYDAY.has(program);

/** Whether an everyday program's word is not surely the plain name it looks: a glob, which may find a link, a file of more words (@list), or an address, at its start or in it. */
const notPlain = (word: string): boolean => varies(word) || /^@|^[a-z][\w+.-]*:|:\/\//i.test(word);

/**
 * Where a kept line would run: what is there, and where a path leads once its
 * links are followed, from the workspace root where it is inside. Undefined
 * where that cannot be told.
 */
export interface KeptPlace extends Place {
  leads: (path: string) => string | undefined;
}

/** With no workspace to look in, every name a line writes is taken to be there. */
const ALL_THERE: KeptPlace = { file: () => true, folder: () => true, cwd: ".", leads: (path) => path };

/** A name no kept line may touch: a hidden one or one of KOS's own, anywhere, or one kept at the workspace's top. */
const outOfReach = (path: string): boolean => namesProtected(path) || (path !== "." && keptAtTop(foldName(path.split("/")[0]!)));

/**
 * Whether a word is, holds or leads to a name out of reach. Git's config, the
 * shells' and the package managers' are such, and name programs to run:
 * written under one kept yes, they would run under another, or with the next
 * line the owner approves.
 */
function reachesHidden(program: string, args: string[], { cwd, leads }: KeptPlace): boolean {
  const parts = pathArgs(program, args).flatMap((word) => [word, ...word.split(/[=|,:{}]/), word.replace(/^-\w/, "")]);
  return parts.some((part) => {
    const path = part.startsWith("/") ? part : rootPath(part, cwd);
    const to = leads(path);
    return to === undefined || outOfReach(shown(path)) || outOfReach(to);
  });
}

/**
 * The program a remembered yes would name for this line, or undefined where
 * none covers it: more than one command, one that cannot be surely read
 * (shellwords.ts), a redirect to anything but /dev/null, an assignment, a
 * program that may not be kept, a hidden file named (reachesHidden), or a line
 * that deletes, writes over what is there or uses the network. A program Auto
 * knows is covered as far as Auto can tell it harmless; an everyday one it does
 * not know, with whatever plain words follow it but an address.
 * What a script or a program does by itself is not seen.
 */
export function programOf(command: string, place: KeptPlace = ALL_THERE): string | undefined {
  const calls = callsOf(command);
  if (typeof calls === "string" || calls.length !== 1) return undefined;
  const { words, redirects } = calls[0]!;
  const [program = "", ...args] = words;
  if (!rememberable(program) || args.some(hasVariable) || redirects.some(({ target }) => target !== "/dev/null")) return undefined;
  if (reachesHidden(program, args, place) || destructiveCommand(command, place.file, () => false)) return undefined;
  const beyond = known(program) ? shellBeyondAuto(command, place.file, place.cwd, place.folder) : args.some(notPlain);
  return beyond ? undefined : program;
}
