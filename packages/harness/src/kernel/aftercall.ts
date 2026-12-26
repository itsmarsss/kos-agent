import { placePath, type FileHome, type TaintSource } from "@kos/shared";

import type { ToolExecution, ToolRegistry } from "../agent/registry.js";
import { noteFollowed, type Taint } from "../risk/taint.js";
import { fileTainted, readFrom, readsPrivate, type ReadContext } from "../risk/untrusted.js";
import { changed } from "./marks.js";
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
 * It happens after the call did. So a step of it that fails is reported
 * and passed over, never told as the call's own failure.
 */

export interface AfterCallDeps {
  registry: Pick<ToolRegistry, "untrusted">;
  /** Table-name prefixes of projects a guest may write in: rows read from them taint the turn. */
  guestTables?: () => readonly string[];
  /** Tables tainted turns wrote, and the hook that keeps more: rows read back from them taint the turn that reads them. */
  taintedTables?: { list(): readonly string[]; add(tables: readonly string[]): void };
  /**
   * Reads what a call could write before it runs and returns what compares
   * after (kernel/rowmarks.ts): a tainted turn's changes are kept cell by
   * cell, and a clean write clears what it rewrote. A job's fixed post read
   * from a kept row asks (kernel/jobposts.ts).
   */
  rowWrites?: RowWrites;
  /** Whether a chat's history holds text the owner did not write, for a call reading that chat. */
  chatTainted?: (conversationId: string) => boolean;
  /** Looks at a folder's files and at the workspace's tables, before and after a program runs (marks.ts). */
  marks?: { files(folder: string): Map<string, string>; tables(): Map<string, string> };
  /** Files that came from outside or a tainted turn wrote, from the workspace's root, and the hook that keeps more. */
  taintedFiles?: { list(): readonly string[]; add(paths: readonly string[]): void };
  /** Told of each call that ran, once what it changed is known: how a connected account's text and an outside app's files are followed. */
  followed?: (call: FollowedCall) => void;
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
}

/** File tools that write, copy or move: where a file came from goes with it. */
const FILE_WRITES = new Set(["files.write", "files.edit", "files.cp", "files.mv", "export.query", "tex.pdf"]);
/** Of them, those that put another thing there than the file they name was. */
const FILE_COPIES = new Set(["files.cp", "files.mv"]);
/** Programs whose files are told only by looking. */
const PROGRAMS = new Set(["shell.run", "python.run"]);

/** Do a step of keeping what a call that ran left; its failure is not the call's. */
export function keepSafely<T>(what: string, step: () => T): T | undefined {
  try {
    return step();
  } catch (err) {
    console.error(`${what}: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
}

/** Where a call's path lands, from the workspace's root. */
export const placedIn = (home: FileHome | undefined) => (path: string): string => (home ? placePath(home, path).path : path.replace(/^workspace:/i, "").replace(/^(\.?\/)+/, ""));

/** The folder a program runs in. */
export const ranFrom = (input: Record<string, unknown>, home: FileHome | undefined): string => (typeof input["cwd"] === "string" ? placedIn(home)(input["cwd"]) : (home?.folder ?? ""));

/** Look before a call runs at what it could change unseen. The hook returned keeps what it read and left, told what it answered and, for a browser step, the site its tab is on by then. */
export function watchCall(deps: AfterCallDeps, call: WatchedCall): (result: ToolExecution, site?: string) => void {
  const { tool, input, taint, home } = call;
  const place = placedIn(home);
  const folder = ranFrom(input, home);
  const programFiles = watchFiles(deps, call, folder, place);
  const programTables = tool === "skills.run" ? deps.marks?.tables() : undefined;
  // Whether this turn had read outside text before the call, not after what the call itself returns.
  const rows = deps.rowWrites?.watch(tool, input, taint.tainted, call.job);

  return (result, site) => {
    const step = <T>(work: () => T): T | undefined => keepSafely(`${tool} ran, and what it left was not all kept`, work);
    const tables = (rows && step(rows)) ?? [];
    const files = (programFiles && step(programFiles)) ?? [];
    const read = step(() => source(result, site));
    step(() => {
      if (read) {
        taint.mark(read);
        taint.saw(result.content);
      }
      if (readsPrivate(tool, input)) {
        taint.markPrivate();
        taint.notePrivate(result.content);
      }
      noteFollowed(tool, input, taint);
    });
    // What a tainted turn stores is as untrusted as what it read: the tables whose cells it changed, as SQLite told them.
    if (taint.tainted && tables.length) step(() => deps.taintedTables?.add(tables));
    if (programTables) step(() => deps.taintedTables?.add(changed(programTables, deps.marks!.tables())));
    if (files.length) step(() => deps.taintedFiles?.add(files));
    if (result.isError) return;
    step(written);
    step(() => deps.followed?.({ chat: call.chat, tool, input, result: result.content, read, tables, files, wrote: FILE_COPIES.has(tool) ? [] : targets(), place, folder }));
  };

  function context(site?: string): ReadContext {
    return {
      ...(site ? { site } : {}),
      guestTables: deps.guestTables?.() ?? [],
      taintedTables: deps.taintedTables?.list() ?? [],
      ...(deps.chatTainted ? { chatTainted: deps.chatTainted } : {}),
      taintedFiles: deps.taintedFiles?.list() ?? [],
      place,
      ...(home ? { folder: home.folder } : {}),
    };
  }

  function source(result: ToolExecution, site: string | undefined): TaintSource | undefined {
    const known = context(site);
    return readFrom(tool, input, result.content, known) ?? deps.registry.untrusted(tool, input, result, known);
  }

  /** The files the call names to write. */
  function targets(): string[] {
    if (!FILE_WRITES.has(tool)) return [];
    const named = ["to", "path"].flatMap((key) => (typeof input[key] === "string" ? [place(input[key])] : []));
    return tool === "tex.pdf" ? named.map((path) => path.replace(/\.tex$/i, ".pdf")) : named;
  }

  /** A file keeps where it came from: written by a tainted turn, moved, copied or typeset from one that came from outside, or exported from rows that did. */
  function written(): void {
    const known = context();
    const from = ["from", ...(tool === "tex.pdf" ? ["path"] : [])].some((key) => typeof input[key] === "string" && fileTainted(place(input[key]), known));
    const rows = tool === "export.query" && readFrom("sql", { sql: input["query"] }, "", known) !== undefined;
    if ((taint.tainted || from || rows) && targets().length) deps.taintedFiles?.add(targets());
  }
}

/** The files a program may change, looked at now: for a tainted turn's run, or one naming a file from outside. The hook returned names those it did. */
function watchFiles(deps: AfterCallDeps, { tool, input, taint, home }: WatchedCall, folder: string, place: (path: string) => string): (() => string[]) | undefined {
  const { marks } = deps;
  if (!marks || !PROGRAMS.has(tool)) return undefined;
  const outside = deps.taintedFiles?.list() ?? [];
  const said = ["command", "code"].map((key) => (typeof input[key] === "string" ? input[key] : "")).join("\n");
  // A path named as the workspace names it, or as the run's own folder does.
  const own = home?.folder ? `${home.folder}/` : "";
  const names = outside.some((file) => said.includes(file) || (own !== "" && file.startsWith(own) && said.includes(file.slice(own.length))));
  if (!taint.tainted && !names && !fileTainted(said, {})) return undefined;
  const look = (): Map<string, string> => new Map(foldersOf(home, folder, input["writes"] !== undefined, place).flatMap((at) => [...marks.files(at)]));
  const before = look();
  return () => changed(before, look());
}

/** Where a run may leave files: the whole workspace from the root or when it may write it all, else its home's folders, scratch and where it ran. */
function foldersOf(home: FileHome | undefined, ran: string, wide: boolean, place: (path: string) => string): string[] {
  if (wide || !home || home.folder === "") return [""];
  const all = [home.folder, ...(home.also ?? []).map(place), "scratch", ran];
  return [...new Set(all)].filter((at, _i, folders) => !folders.some((other) => at !== other && at.startsWith(`${other}/`)));
}
