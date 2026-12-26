import { listed } from "../risk/outsidefiles.js";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

import { outsideCaller, turnStop, type OutsideCaller } from "../kernel/caller.js";
import { closedToApp, firstSegment, foldName, leftOutNote, RESERVED } from "../kernel/files.js";
import type { EmbeddingProvider } from "../memory/embeddings.js";
import type { EventLog } from "../memory/events.js";
import type { KosModule, ModuleContext } from "../modules/loader.js";
import { requireServices } from "../modules/loader.js";
import { childEnv, findProgram } from "../sandbox/env.js";
import { jailedProgram, type JailedCommand } from "../sandbox/jail.js";
import type { Workspace } from "../store/workspace.js";
import { isKosState, reservedReadRefusal } from "./files.js";
import { maintains } from "./fence.js";
import { placeFor } from "./home.js";
import { scan } from "./scan.js";
import { reachOf } from "./sql.js";

const exec = promisify(execFile);

/** Longest a grep may run before it is killed. */
export const GREP_TIMEOUT_MS = 30_000;

export interface SearchModuleOptions {
  /** Wire these to enable the semantic search tool; grep needs neither. */
  events?: EventLog;
  embedder?: EmbeddingProvider;
  /** ripgrep binary; injectable for tests. */
  rgPath?: string;
  /** Files kept as from outside or written after reading outside text, from the workspace's root (taint.files). */
  outside?: () => readonly string[];
}

/** A path in a folder of what came from outside: what the owner was sent, what a browser downloaded. */
const INBOUND_PATH = /(^|\/)(uploads|downloads)\//i;

/** The files a hit's line may be from: a path may hold ":3:" itself, and so may the line's text, so every place it could split is one. */
const pathsOf = (line: string): string[] => [...line.matchAll(/:\d+:/g)].map((m) => line.slice(0, m.index).replace(/^(\.\/)+/, ""));

/** Hits in what an outside app's work may not open, taken out: how many, and never where. */
function withoutClosed(ws: Workspace, app: OutsideCaller, output: string): string {
  const closed = new Map<string, boolean>();
  const shut = (path: string): boolean => {
    if (!closed.has(path)) closed.set(path, closedToApp(ws, path, app));
    return closed.get(path)!;
  };
  const lines = output.split("\n");
  const open = lines.filter((line) => !pathsOf(line).some(shut));
  if (open.length === lines.length) return output;
  return [...(open.length ? open : ["(no other matches)"]), leftOutNote(lines.length - open.length, "matching")].join("\n");
}

/**
 * Hits in files that came from outside, left out of a search that did not
 * ask for them.
 *
 * A search across the workspace for a word the owner used hit a
 * line of a file a tainted turn had written, and that one line tainted a
 * book-shopping turn as having read it. Outside text a search was not looking
 * for is not brought into the turn: it is counted, and `outside: true` (or a
 * path that is itself such a file or folder) brings it in, tainting the turn
 * as reading it does.
 */
export function withholdOutside(output: string, outside: readonly string[]): string {
  if (output === "(no matches)") return output;
  const kept: string[] = [];
  const files = new Set<string>();
  let left = 0;
  for (const line of output.split("\n")) {
    const path = pathsOf(line).find((p) => INBOUND_PATH.test(p) || listed(outside, p));
    if (path !== undefined) {
      left++;
      files.add(path);
    } else kept.push(line);
  }
  if (!left) return output;
  const note = `(${left} matching line${left === 1 ? "" : "s"} in ${files.size} file${files.size === 1 ? "" : "s"} that came from outside, or were written after reading outside text, left out: reading them taints this turn. Search again with outside: true if the task needs them.)`;
  return [...(kept.length ? kept : ["(no other matches)"]), note].join("\n");
}

function str(input: Record<string, unknown>, key: string): string {
  const v = input[key];
  if (typeof v !== "string" || v === "") throw new Error(`missing arg: ${key}`);
  return v;
}

/**
 * The program to run for a grep: ripgrep in the jail a read-only shell line
 * gets (no writes, no network, sealed, none of KOS's own files) where this
 * platform has one. Where it has none the grep still runs, since its
 * arguments can no longer name a program and its environment is the
 * child's allow-list, not the host's.
 */
function grepProgram(ws: Workspace, rgPath: string, args: string[], hidden: string[]): JailedCommand {
  try {
    return jailedProgram(rgPath, args, { workspaceRoot: ws.root, writes: [], hidden, network: false, sealed: true });
  } catch {
    return { file: rgPath, args };
  }
}

/**
 * Exact grep via ripgrep, jailed to the workspace. The optional `path` arg
 * starts from the calling turn's own folder, as every file tool's does, and
 * is resolved through the jail, so the search can never read outside the root.
 * The pattern goes after -e and the folder after --, so neither is ever read
 * as one of ripgrep's flags (--pre names a program it runs on every file).
 * A pattern may start with - for that reason.
 * KOS's own state and database are left out, as files.read leaves them.
 * ripgrep exits 1 with no matches, which is a normal empty result, not an error.
 * With no ripgrep on the child's PATH the search runs in Node instead.
 */
async function grep(
  ws: Workspace,
  ctx: ModuleContext,
  rgPath: string,
  input: Record<string, unknown>,
  opts: SearchModuleOptions,
): Promise<string> {
  const app = outsideCaller();
  const all = await grepAll(ws, ctx, rgPath, input);
  const found = app ? withoutClosed(ws, app, all) : all;
  const outside = opts.outside?.() ?? [];
  const asked = typeof input.path === "string" ? placeFor(ws, ctx, input.path).rel : "";
  // Asked for outside text by name, or by its folder: given whole.
  const named = input.outside === true || INBOUND_PATH.test(`${asked}/`) || outside.includes(asked);
  return named ? found : withholdOutside(found, outside);
}

async function grepAll(
  ws: Workspace,
  ctx: ModuleContext,
  rgPath: string,
  input: Record<string, unknown>,
): Promise<string> {
  const pattern = str(input, "pattern");
  const asked = typeof input.path === "string" ? input.path : ".";
  if (asked.startsWith("-")) throw new Error("a path starting with - reads as a flag: start it with ./");
  const placed = placeFor(ws, ctx, asked);
  const reach = reachOf(ctx);
  if (isKosState(ws, placed.rel)) throw new Error(".kos is KOS's own state and is not searched; a result set aside in this chat comes back with context.recall");
  const refused = reservedReadRefusal(ws, placed.rel, reach);
  if (refused) throw new Error(refused);
  // What a search walks past at the workspace root: .kos always, the rest of KOS's own unless Maintenance asks. Run from the root on a relative path, a leading / anchors each there, so a project's own locks/ or profile.json is still searched.
  const left = [...RESERVED].filter((name) => name === ".kos" || !maintains(reach));
  const globs = left.flatMap((name) => ["--iglob", `!/${name}`]);
  const args = ["--line-number", "--no-heading", "--color", "never", ...globs, "-e", pattern, "--", placed.rel || "."];
  const env = childEnv({ home: ws.root });
  const binary = rgPath.includes("/") ? (existsSync(rgPath) ? rgPath : undefined) : findProgram(rgPath, env.PATH ?? "");
  if (!binary) {
    /*
     * No ripgrep on this machine. Search anyway.
     *
     * This used to throw, which took a core capability away based on what
     * the owner happened to have installed, and the agent had no way to know
     * in advance: it would try, fail, and work around it badly. Note that
     * `rg` being on an interactive PATH proves nothing, because it is often
     * a shell function, and a spawned process cannot call one of those.
     */
    const skipped = new Set(left);
    const result = scan(ws.root, placed.abs, pattern, { skip: (rel) => skipped.has(foldName(firstSegment(rel))) });
    if (result.lines.length === 0) return "(no matches)";
    return [...result.lines, result.truncated ? "(stopped early: too many matches or files)" : ""].filter(Boolean).join("\n");
  }
  const program = grepProgram(ws, binary, args, [...left, ".env"].map((name) => join(ws.root, name)));
  const signal = turnStop.getStore();
  try {
    const { stdout } = await exec(program.file, program.args, {
      cwd: ws.root,
      env,
      maxBuffer: 4_000_000,
      timeout: GREP_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    });
    return stdout.trim() || "(no matches)";
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string };
    if (e.code === 1) return "(no matches)"; // ripgrep: no matches found
    // 2 is an error somewhere in the walk (a file the jail refuses); what it found besides still stands.
    if (e.code === 2 && e.stdout?.trim()) return e.stdout.trim();
    throw err;
  }
}

export function defineSearchTools(
  ws: Workspace,
  ctx: ModuleContext,
  opts: SearchModuleOptions,
): void {
  const rgPath = opts.rgPath ?? "rg";

  ctx.registerTool(
    {
      name: "search.grep",
      description:
        "Exact/literal text search via ripgrep, in your own folder (your project's, or the whole workspace at the root) unless path says where: a relative path is inside your folder, workspace:<path> is from the workspace root, and workspace: alone searches everything. " +
        "Hits in files that came from outside (uploads, downloads, what was written after reading a page or a mail) are counted, not shown, unless `outside: true` or the path names them.",
      inputSchema: {
        type: "object",
        properties: { pattern: { type: "string" }, path: { type: "string" }, outside: { type: "boolean", description: "also show hits in files that came from outside" } },
        required: ["pattern"],
      },
    },
    (input) => grep(ws, ctx, rgPath, input, opts),
    { floor: "safe" },
  );

  if (opts.events && opts.embedder) {
    const events = opts.events;
    const embedder = opts.embedder;
    ctx.registerTool(
      {
        name: "search.semantic",
        description:
          "Search everything that has been said, by meaning and by words at once: what the owner and KOS said in any conversation, with when and where.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string" },
            userId: { type: "string" },
            k: { type: "number" },
          },
          required: ["query"],
        },
      },
      async (input) => {
        const [embedding] = await embedder.embed([str(input, "query")]);
        if (!embedding) return "[]";
        const userId = typeof input.userId === "string" ? input.userId : "owner";
        const k = typeof input.k === "number" ? input.k : 5;
        const hits = events.search({ userId, query: str(input, "query"), embedding, k });
        return JSON.stringify(
          hits.map((h) => ({
            text: h.text,
            who: h.role,
            when: new Date(h.ts).toISOString(),
            ...(h.projectSlug ? { project: h.projectSlug } : {}),
            ...(h.conversationId ? { conversation: h.conversationId } : {}),
          })),
        );
      },
      { floor: "safe" },
    );
  }
}

/**
 * The `search` tool module: exact grep (ripgrep) plus optional semantic search
 * (embeddings via sqlite-vec). Both read-only and safe. Semantic registers only
 * when an episodic store and embedder are wired.
 */
export function createSearchModule(opts: SearchModuleOptions = {}): KosModule {
  const provides = [{ kind: "tool" as const, name: "search.grep", version: "1.0.0" }];
  if (opts.events && opts.embedder) {
    provides.push({ kind: "tool", name: "search.semantic", version: "1.0.0" });
  }
  return {
    manifest: { name: "search", version: "1.0.0", provides, riskTier: "safe" },
    activate(ctx) {
      const { workspace } = requireServices(ctx);
      defineSearchTools(workspace, ctx, opts);
    },
  };
}
