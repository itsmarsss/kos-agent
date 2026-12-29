import { readOnlyLine } from "../risk/readonly.js";
import { isSqlWrite } from "../risk/rules.js";

/**
 * What a call could change, by its tool and arguments: where the journal
 * looks before and after it. A tool KOS keeps no journal for and that is
 * not a read is listed on the sheet as done beyond undo, never attempted.
 */
export interface Effects {
  /** Workspace paths, as the call names them (placed from the turn's home by the caller). */
  paths?: string[];
  /** The turn's write roots: a program's folder, or the workspace. */
  writeRoots?: true;
  /** Its jail may write the whole workspace whatever its home: what it changes past the roots is looked for too. */
  wide?: true;
  /** Copy files before the call; false for a run that only adds new outputs. */
  stage?: boolean;
  /** Which tables to read: the sql statement's plan, the tasks lists, every project table, or KOS's own. */
  tables?: "plan" | "tasks" | "projects" | readonly string[];
  artifacts?: true;
  /** A schema change: what the ledger gained is journaled (every watched call is checked for one). */
  schema?: true;
  /** Neither journaled nor a read: listed as done beyond undo. */
  outside?: true;
}

/** KOS's own tables a tool family changes, journaled by row like a project's. */
export const SCHEDULE_TABLES = ["crons"] as const;
export const MEMORY_TABLES = ["memory_claims", "memory_evidence", "memory_forgotten"] as const;
export const PROJECT_TABLES = ["manifest"] as const;
/** KOS's own calendar: events, deadlines and reminders, each a row. */
export const CALENDAR_TABLES = ["calendar_events"] as const;

const FILE_PATHS: Record<string, readonly string[]> = {
  "files.write": ["path"],
  "files.edit": ["path"],
  "files.mkdir": ["path"],
  "files.cp": ["to"],
  "files.mv": ["from", "to"],
  "files.rm": ["path"],
};

/** Memory tools that change what KOS believes (claims); the rest read, or write the log, which is not journaled. */
const MEMORY_WRITES = new Set(["memory.remember", "memory.forget", "memory.merge", "memory.archive", "memory.flag"]);

/** Last words of a tool's name that only read. */
const READ_VERBS = new Set([
  "read", "ls", "list", "get", "look", "tabs", "history", "guide", "check", "recall", "tags", "threads", "thread", "trace",
  "pages", "unread", "logs", "devices", "messages", "channels", "reactions", "search", "semantic", "grep", "status",
  "review", "members",
]);

/** Tools that only read whatever their last word says. */
const READS = new Set(["context.recall", "export.query", "calendar.range"]);

const last = (tool: string): string => tool.slice(tool.lastIndexOf(".") + 1);

export function effectsOf(tool: string, input: Record<string, unknown>): Effects {
  const keys = FILE_PATHS[tool];
  if (keys) return { paths: keys.map((k) => (typeof input[k] === "string" ? (input[k] as string) : "")).filter(Boolean), stage: true };
  if (tool === "sql") return isSqlWrite(typeof input["sql"] === "string" ? input["sql"] : "") ? { tables: "plan" } : {};
  // A line that provably only reads runs jailed read-only (tools/shell.ts): nothing to look at.
  if (tool === "shell.run") return readOnlyLine(typeof input["command"] === "string" ? input["command"] : "") !== undefined ? {} : { writeRoots: true, stage: true };
  if (tool === "skills.run") return { writeRoots: true, wide: true, stage: true, tables: "projects", ...(typeof input["name"] === "string" ? { paths: [`skills/${input["name"]}`] } : {}) };
  if (tool === "python.run") return { paths: ["scratch/python"], stage: false };
  if (tool === "tasks.add" || tool === "tasks.complete" || tool === "tasks.set_due") return { tables: "tasks" };
  if (tool === "calendar.add" || tool === "calendar.update" || tool === "calendar.remove") return { tables: CALENDAR_TABLES };
  if (tool === "tasks.create_list" || tool === "systems.project_create") return { tables: PROJECT_TABLES, schema: true };
  if (tool === "systems.migrate") return { schema: true };
  if (tool === "cron.schedule" || tool === "cron.set_check" || tool === "cron.remove") return { tables: SCHEDULE_TABLES };
  if (MEMORY_WRITES.has(tool)) return { tables: MEMORY_TABLES };
  if (tool.startsWith("artifacts.")) return READ_VERBS.has(last(tool)) ? {} : { artifacts: true };
  if (tool === "http.fetch") return isRead(input["method"]) ? {} : { outside: true };
  if (READS.has(tool) || READ_VERBS.has(last(tool)) || tool.startsWith("search.")) return {};
  return { outside: true };
}

const isRead = (method: unknown): boolean => method === undefined || (typeof method === "string" && /^(get|head)$/i.test(method));
