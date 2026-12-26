import { placePath, type FileHome, type TaintSource } from "@kos/shared";

import type { ToolExecution, ToolRegistry } from "../agent/registry.js";
import { writtenTables } from "../risk/rules.js";
import { noteFollowed, type Taint } from "../risk/taint.js";
import { namedIn } from "../risk/outsidefiles.js";
import { fileTainted, readFrom, readsPrivate, type ReadContext } from "../risk/untrusted.js";
import { ownJail } from "../sandbox/jail.js";
import { codeOf } from "../tools/fence.js";
import { outsideCaller } from "./caller.js";
import { pythonFolders, writeFolders } from "./home.js";
import { changed } from "./marks.js";
import type { OutsideRowids } from "./outsiderows.js";
import type { RowWrites } from "./rowmarks.js";

/**
 * What a call leaves behind it, kept by one function for every call that
 * runs: one a turn makes (guarded.ts) and one the owner approved after its
 * turn had gone on (decisions.ts). What it read taints the turn; what a
 * tainted turn wrote (tables by their cells, files by looking before and
 * after a program, paths a tool names) is as untrusted as what it read,
 * for whoever reads it back; and where a connected account's text went,
 * and whose files these are, is followed with it.
 *
 * It happens after the call did. So a step of it that fails is reported and
 * passed over, never told as the call's own failure; and since what it
 * would have found is then unknown, the turn counts as tainted, and so does
 * all the call could have written, and health says so.
 */

export interface AfterCallDeps {
  registry: Pick<ToolRegistry, "untrusted">;
  /** Table-name prefixes of projects a guest may write in: rows read from them taint the turn. */
  guestTables?: () => readonly string[];
  /** Which of the names given is a table holding what a tainted turn wrote, and the hook that keeps all a table holds now: rows read back from them taint the turn that reads them. */
  taintedTables?: { among(names: readonly string[]): string | undefined; add(tables: readonly string[]): void };
  /** Which of a table's rows hold what a tainted turn wrote, for a tool that says which rows it read. */
  outsideRows?: (table: string) => OutsideRowids;
  /**
   * Reads what a call could write before it runs and returns what compares
   * after (kernel/rowmarks.ts): a tainted turn's changes are kept cell by
   * cell. A job's fixed post read from a kept row asks (kernel/jobposts.ts).
   */
  rowWrites?: RowWrites;
  /** The project tables a call other than sql could write, for where its cells could not be compared. */
  couldWrite?: (tool: string, input: Record<string, unknown>) => string[];
  /** Whether a chat's history holds text the owner did not write, for a call reading that chat. */
  chatTainted?: (conversationId: string) => boolean;
  /** Looks at a folder's files, before and after a program runs (marks.ts). */
  marks?: { files(folder: string): Map<string, string> };
  /** Files that came from outside or a tainted turn wrote, from the workspace's root, and the hook that keeps more. */
  taintedFiles?: { list(): readonly string[]; add(paths: readonly string[]): void };
  /** Told of each call that ran, once what it changed is known: how a connected account's text and an outside app's files are followed. */
  followed?: (call: FollowedCall) => void;
  /** Told, once a call's marks are kept, that they were, or why some could not be. */
  settled?: (failure?: string) => void;
  /** Told that a call that ran is on the record, or why it could not be. */
  recorded?: (failure?: string) => void;
}

/** A call that ran, as what follows text through it reads it. */
export interface FollowedCall {
  chat: string | undefined;
  tool: string;
  input: Record<string, unknown>;
  result: string;
  /** What outside text it read. */
  read: TaintSource | undefined;
  /** The project tables whose cells it changed, and the files a program of it did, from the workspace's root. */
  tables: readonly string[];
  files: readonly string[];
  /** The file it wrote itself, named by the call. */
  wrote: readonly string[];
  place: (path: string) => string;
  /** The folder a program ran in, from the workspace's root. */
  folder: string;
}

export interface WatchedCall {
  tool: string;
  /** As it runs, its secrets placed. */
  input: Record<string, unknown>;
  taint: Taint;
  chat?: string | undefined;
  /** The scheduled job whose run makes it. */
  job?: number | undefined;
  /** Where its paths start from. */
  home?: FileHome | undefined;
  /** The site its browser tab is on, read once it has run: a step may have moved it. */
  site?: () => string | undefined;
}

/** File tools that write, copy or move: where a file came from goes with it. */
const FILE_WRITES = new Set(["files.write", "files.edit", "files.cp", "files.mv", "export.query", "tex.pdf"]);
/** Of them, those that put another thing there than the file they name was. */
const FILE_COPIES = new Set(["files.cp", "files.mv"]);
/** Programs whose files are told only by looking. */
const PROGRAMS = new Set(["shell.run", "python.run"]);
/** Calls whose answer is what a program printed, one that failed too. */
const PRINTS = new Set([...PROGRAMS, "skills.run", "skills.test"]);

/** Do a step of keeping what a call that ran left; its failure is not the call's. */
export function keepSafely<T>(what: string, step: () => T): T | undefined {
  try {
    return step();
  } catch (err) {
    console.error(`${what}: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
}

/** Put a call that ran on the record. A row that cannot be written is not the call's failure, and health says so. */
export function recordSafely(deps: Pick<AfterCallDeps, "recorded">, tool: string, record: () => unknown): void {
  let failure: string | undefined;
  try {
    record();
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
    console.error(`${tool} ran, and is not on the record: ${failure}`);
  }
  deps.recorded?.(failure);
}

/** Where a call's path lands, from the workspace's root. */
export const placedIn = (home: FileHome | undefined) => (path: string): string => (home ? placePath(home, path).path : path.replace(/^workspace:/i, "").replace(/^(\.?\/)+/, ""));

/** The folder a program runs in. */
export const ranFrom = (input: Record<string, unknown>, home: FileHome | undefined): string => (typeof input["cwd"] === "string" ? placedIn(home)(input["cwd"]) : (home?.folder ?? ""));

/** Look before a call runs at what it could change unseen. The hook returned keeps what it read and left, told what it answered. */
export function watchCall(deps: AfterCallDeps, call: WatchedCall): (result: ToolExecution) => void {
  const { tool, input, taint, home } = call;
  const { marks } = deps;
  const place = placedIn(home);
  const folder = ranFrom(input, home);
  let failure: string | undefined;
  const programFiles = marks && PROGRAMS.has(tool) && (step(leavesOutsideText) ?? true) ? between(() => new Map(writtenBy(tool, home, folder, input["writes"] !== undefined).flatMap((at) => [...marks.files(at)]))) : undefined;
  const rows = watchRows();

  return (result) => {
    // One that failed may have written before it did.
    const tables = rows();
    const files = programFiles?.() ?? [];
    const read = step(() => source(result));
    step(() => {
      if (read) {
        taint.mark(read);
        taint.saw(result.content);
      }
    });
    step(() => {
      if (readsPrivate(tool, input)) {
        taint.markPrivate();
        taint.notePrivate(result.content);
      }
      noteFollowed(tool, input, taint);
    });
    if (files.length) step(() => deps.taintedFiles?.add(files));
    const written = result.isError ? [] : targets();
    if (written.length && (taint.tainted || fromOutside())) step(() => deps.taintedFiles?.add(written));
    // One that failed is followed where it changed something first, and a program always: what it printed before is in the answer.
    if (!result.isError || PRINTS.has(tool) || tables.length) step(() => deps.followed?.({ chat: call.chat, tool, input, result: result.content, read, tables, files, wrote: FILE_COPIES.has(tool) ? [] : written, place, folder }));
    keepSafely(`${tool}: health was not told`, () => deps.settled?.(failure));
  };

  /** One step of the marking. When it fails, what it would have marked is unknown: the turn is tainted. */
  function step<T>(work: () => T): T | undefined {
    const what = `${tool}: what it read and left was not all kept`;
    return keepSafely(what, () => {
      try {
        return work();
      } catch (err) {
        failure ??= err instanceof Error ? err.message : String(err);
        keepSafely(what, () => taint.mark({ kind: "program", where: tool }));
        throw err;
      }
    });
  }

  /** What differs once the hook runs from what is there now; all that either look saw, where one of them failed. */
  function between(look: () => Map<string, string>): () => string[] {
    const before = step(look);
    return () => {
      const after = step(look);
      return before && after ? changed(before, after) : [...(before ?? after ?? new Map<string, string>()).keys()];
    };
  }

  /** Keeps the cells the call changed and names their tables; every table it could write, whole, where they could not be compared. */
  function watchRows(): () => readonly string[] {
    const whole = (): readonly string[] => {
      const all = step(couldWrite) ?? [];
      step(() => deps.taintedTables?.add(all));
      return all;
    };
    // Whether this turn had read outside text before the call, not after what the call itself returns.
    const watched = step(() => ({ after: deps.rowWrites?.watch(tool, input, taint.tainted, call.job) }));
    if (!watched) return whole;
    const { after } = watched;
    return () => (after ? (step(after) ?? whole()) : []);
  }

  function couldWrite(): string[] {
    if (tool === "sql") return typeof input["sql"] === "string" ? writtenTables(codeOf(input["sql"])) : [];
    return deps.couldWrite?.(tool, input) ?? [];
  }

  function context(): ReadContext {
    const site = tool.startsWith("browser.") ? call.site?.() : undefined;
    return {
      ...(site ? { site } : {}),
      guestTables: deps.guestTables?.() ?? [],
      taintedAmong: (names) => deps.taintedTables?.among(names),
      ...(deps.outsideRows ? { outsideRows: deps.outsideRows } : {}),
      ...(deps.chatTainted ? { chatTainted: deps.chatTainted } : {}),
      taintedFiles: deps.taintedFiles?.list() ?? [],
      place,
      ...(home ? { folder: home.folder } : {}),
    };
  }

  function source(result: ToolExecution): TaintSource | undefined {
    const known = context();
    return readFrom(tool, input, result.content, known) ?? deps.registry.untrusted(tool, input, result, known);
  }

  /** The files the call names to write. */
  function targets(): string[] {
    if (!FILE_WRITES.has(tool)) return [];
    const named = ["to", "path"].flatMap((key) => (typeof input[key] === "string" ? [place(input[key])] : []));
    return tool === "tex.pdf" ? named.map((path) => path.replace(/\.tex$/i, ".pdf")) : named;
  }

  /** A file keeps where it came from: moved, copied or typeset from one that came from outside, or exported from rows that did. */
  function fromOutside(): boolean {
    return (
      step(() => {
        const known = context();
        if (tool === "export.query") return readFrom("sql", { sql: input["query"] }, "", known) !== undefined;
        return ["from", ...(tool === "tex.pdf" ? ["path"] : [])].some((key) => typeof input[key] === "string" && fileTainted(place(input[key]), known));
      }) ?? true
    );
  }

  /** Whether a program's files are looked at: in a tainted turn's run, or one naming a file from outside. */
  function leavesOutsideText(): boolean {
    if (taint.tainted) return true;
    const said = ["command", "code"].map((key) => (typeof input[key] === "string" ? input[key] : "")).join("\n");
    return fileTainted(said, {}) || namedIn(said, deps.taintedFiles?.list() ?? [], home?.folder) !== undefined;
  }
}

/**
 * The folders a program's files are looked at in: those its sandbox lets it
 * write, so a file saved beside it meanwhile is not taken for the
 * program's. Where only the container holds it, where it ran besides.
 */
function writtenBy(tool: string, home: FileHome | undefined, ran: string, wide: boolean): string[] {
  const scope = tool === "python.run" ? pythonFolders() : wide && !outsideCaller() ? [""] : home ? (writeFolders(home) ?? [""]) : [ran];
  const all = [...new Set([...scope, ...(ownJail() ? [] : [ran])])];
  // The whole workspace may be more than one look counts: where it ran is looked at first.
  return all.includes("") ? [...new Set([ran, ""])] : all.filter((at) => !all.some((other) => at !== other && at.startsWith(`${other}/`)));
}
