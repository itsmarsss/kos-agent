import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { FULL_ACCESS, SERVER_TRUST } from "@kos/shared";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";

import type { ApprovalQueue, PendingAction } from "../ops/approvals.js";
import type { SecretsRegistry } from "../secrets/secrets.js";
import { withFileLock } from "../secrets/vaultfs.js";
import { HomeRecord } from "../store/homerecord.js";
import { floorFor, hasOff, named, parseMcpConfig, readMcpConfig, upsertMcpServers, withFloors, withoutFloors, type McpServerConfig } from "./mcp.js";
import { judged, settledBy, unseenBut, type Said, type ToolMarks } from "./mcpmarks.js";
import { pathHint } from "./mcpfolder.js";
import { hash, toolHash } from "./mcphash.js";
import { shownEntry } from "./mcpmask.js";

/**
 * Which servers of mcp.json may start: those the owner approved, or added
 * from the dashboard or the `kos` command, each as it was then and turned
 * on by them.
 *
 * mcp.json is in the workspace, and what it names runs beside KOS in no
 * jail. So KOS keeps a record of each entry in its own home, out of every
 * held program's reach: hashes, never a value. An entry with no record, or
 * changed, or turned on by another hand, does not start: it waits on one
 * ask, and a no leaves it off. Nothing is approved by default, a workspace
 * KOS has no record for included.
 */

type Servers = Record<string, McpServerConfig>;

/**
 * An approved entry: its fingerprint, a hash of each part to say what
 * changed, whether the owner has it on, the tools KOS itself wrote in it as
 * asking, and what is known of its tools.
 */
interface Approved extends ToolMarks {
  fingerprint: string;
  parts: Record<string, string>;
  on: boolean;
  wrote?: string[];
}

/** A workspace's servers, by name: those approved, the fingerprint of one the owner said no to, and of those there when KOS first looked. */
interface Standing {
  approved: Record<string, Approved>;
  refused: Record<string, string>;
  first: Record<string, string>;
}

export function serverRecordFile(): string {
  return record.file;
}

/** An entry as it reads back from the file, so one approved before it is written matches after. */
function asRead(name: string, server: McpServerConfig): McpServerConfig {
  return parseMcpConfig({ servers: { [name]: server } }).servers[name] ?? {};
}

/** All of an entry but whether it is on, with its name, which its secrets and its tools' floors go by. */
export function serverFingerprint(name: string, server: McpServerConfig): string {
  const { enabled: _on, ...entry } = asRead(name, server);
  return hash([name, entry]);
}

/** What the owner calls each part of an entry. */
const PART_WORDS: Readonly<Record<string, string>> = { command: "command", args: "arguments", cwd: "folder it starts in", url: "address", risk: "what asks", tools: "what asks", untrusted: "what it returns is marked as from outside" };

/** A hash of each part, an environment's and headers' by name; salted by the entry's name. */
function partsOf(name: string, server: McpServerConfig): Record<string, string> {
  const { enabled: _on, env, headers, ...rest } = asRead(name, server);
  const parts = [...Object.entries(rest), ...Object.entries(env ?? {}).map(([k, v]) => [`env ${k}`, v]), ...Object.entries(headers ?? {}).map(([k, v]) => [`header ${k}`, v])] as [string, unknown][];
  return Object.fromEntries(parts.map(([part, value]) => [part, hash([name, part, value])]));
}

/** What differs from the entry approved, in the owner's words and by name alone. */
function changesOf(was: Approved, now: Record<string, string>): string[] {
  const order = Object.keys(PART_WORDS);
  const rank = (part: string): number => (order.indexOf(part) + 1 || order.length + 1);
  const words = [...new Set([...Object.keys(was.parts), ...Object.keys(now)])]
    .filter((part) => was.parts[part] !== now[part])
    .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))
    .map((part) => {
      if (part === "untrusted") return now[part] ? PART_WORDS[part]! : "what it returns is no longer marked as from outside";
      const said = PART_WORDS[part] ?? part.replace(/^(?:env|header) /, "");
      if (said === "what asks" || said === "arguments") return said;
      return !(part in was.parts) ? `${said} added` : !(part in now) ? `${said} removed` : said;
    });
  return [...new Set(words)];
}

const record = new HomeRecord<Standing>("servers.json", "servers");

/** Hold the record while it is read and written back, so the host and the `kos` command never lose each other's change. */
function holding<T>(run: () => T): T {
  const file = serverRecordFile();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  return withFileLock(`${file}.lock`, run);
}

function keptStanding(root: string): Standing | undefined {
  const kept = record.read(root);
  return kept && { approved: named(kept.approved), refused: named(kept.refused), first: named(kept.first) };
}

/** The workspace's record. Its first time, what mcp.json holds is noted as there already, which its asks say, and nothing is approved. */
const standingOf = (root: string): Standing => keptStanding(root) ?? holding(() => keptStanding(root) ?? newStanding(root));

function newStanding(root: string): Standing {
  const first = named(Object.fromEntries(Object.entries(readMcpConfig(root).servers).map(([name, server]) => [name, serverFingerprint(name, server)])));
  const standing = { approved: named<Approved>({}), refused: named<string>({}), first };
  record.write(root, standing);
  return standing;
}

/** The record changed and written back whole, held from the read to the write. */
function change(root: string, make: (standing: Standing) => void): void {
  holding(() => {
    const standing = keptStanding(root) ?? newStanding(root);
    make(standing);
    record.write(root, standing);
  });
}

const marksOf = ({ safe, listed, fresh, full, off }: Approved): ToolMarks => ({ ...(safe ? { safe } : {}), ...(listed ? { listed } : {}), ...(fresh ? { fresh } : {}), ...(full ? { full } : {}), ...(off ? { off } : {}) });
const entryOf = ({ fingerprint, parts, on, wrote }: Approved): Approved => ({ fingerprint, parts, on, ...(wrote ? { wrote } : {}) });
/** As it reads back from the file. */
const asKept = (marks: ToolMarks): unknown => JSON.parse(JSON.stringify(marks));

/** What goes with the owner's word on entries. */
interface Word {
  /** What a save of its sheet said of the tools. */
  said?: Said;
  /** The yes is to an entry the file has already, some of it written by KOS. */
  edited?: true;
  /** The tools a server listed last, where that is known. */
  listed?: (name: string) => ReadonlySet<string> | undefined;
}

/**
 * An entry approved in the record, and as it is to be written: its new tools
 * are in it as asking, for a KOS that reads no marks. Past the bound none is,
 * and one written so before goes once its server lists it no longer; one the
 * owner set stays.
 */
function approve(standing: Standing, name: string, server: McpServerConfig, { said, edited, listed }: Word): McpServerConfig {
  const was = standing.approved[name];
  const kept = was ? marksOf(was) : {};
  const says = named(server.tools);
  const own = new Set(Object.keys(says).filter((tool) => !tool.includes("*")));
  const { off: _off, ...marks } = said ? settledBy(kept, said) : hasOff(server) && !kept.off ? unseenBut(kept, own) : kept;
  // A tool that an entry the owner gives has as safe by name is new no more.
  if (!said && !edited && marks.fresh) marks.fresh = marks.fresh.filter((tool) => says[tool] !== "safe");
  const now = listed?.(name);
  const ours = (was?.wrote ?? []).filter((tool) => says[tool] === "risky" && (said ? !Object.hasOwn(said.set, tool) : edited));
  const gone = ours.filter((tool) => now && !now.has(tool));
  const rest = gone.length ? withoutFloors(server, gone) : server;
  const news = (marks.full ? [] : (marks.fresh ?? [])).filter((tool) => (!now || now.has(tool)) && floorFor(rest, tool) === "safe");
  const entry = news.length ? withFloors(rest, named(Object.fromEntries(news.map((tool) => [tool, "risky" as const])))) : rest;
  const wrote = [...ours.filter((tool) => !gone.includes(tool)), ...news];
  standing.approved[name] = { fingerprint: serverFingerprint(name, entry), parts: partsOf(name, entry), on: entry.enabled !== false, ...(wrote.length ? { wrote } : {}), ...marks, ...(hasOff(entry) ? { off: true } : {}) };
  delete standing.refused[name];
  return entry;
}

/**
 * The owner's own word for these entries, from the dashboard or the `kos`
 * command: kept, then written to mcp.json, and taken back where that fails.
 * KOS stopped between the two leaves the file as it was, which waits for a yes.
 */
export function approveServers(root: string, servers: Servers, word: Word = {}): void {
  holding(() => {
    const standing = keptStanding(root) ?? newStanding(root);
    const before = structuredClone(standing);
    const entries = named(Object.fromEntries(Object.entries(servers).map(([name, server]) => [name, approve(standing, name, server, word)])));
    record.write(root, standing);
    try {
      upsertMcpServers(root, entries);
    } catch (err) {
      record.write(root, before);
      throw err;
    }
  });
}

/** A server the owner removed: put back as it was, it asks. Never throws, as a removal goes on whatever the record says: unreadable, it approves nothing. */
export function forgetServer(root: string, name: string): void {
  try {
    change(root, (standing) => {
      delete standing.approved[name];
      delete standing.refused[name];
    });
  } catch {
    // Said by the next look at the servers.
  }
}

/** The owner turned one on: as they approved it, it is on; any other asks again, as a switch shows no command to say yes to. */
export function turnOnServer(root: string, name: string): void {
  const server = readMcpConfig(root).servers[name];
  change(root, (standing) => {
    const approved = standing.approved[name];
    if (server && approved?.fingerprint === serverFingerprint(name, server)) approved.on = true;
    delete standing.refused[name];
  });
}

/**
 * The entry with npm's and uv's caches in KOS's own home, where a program a
 * server fetches cannot be swapped by a command: its HOME is the workspace.
 * What its own settings name stands.
 */
function withOwnCaches(server: McpServerConfig): McpServerConfig {
  if (!server.command) return server;
  const at = (name: string): string => join(homedir(), ".kos", "server-cache", name);
  const own = new Set(Object.keys(server.env ?? {}).map((name) => name.toLowerCase()));
  const ours = Object.entries({ npm_config_cache: at("npm"), UV_CACHE_DIR: at("uv"), UV_TOOL_DIR: at("uv-tools"), UV_PYTHON_INSTALL_DIR: at("uv-python") });
  return { ...server, env: { ...Object.fromEntries(ours.filter(([name]) => !own.has(name.toLowerCase()))), ...server.env } };
}

/** What the ask keeps: all that decides what would run and what its tools may do unasked, its keys hidden by name. */
function askArgs(name: string, server: McpServerConfig, standing: Standing): Record<string, unknown> {
  const fingerprint = serverFingerprint(name, server);
  const was = standing.approved[name];
  return {
    server: name,
    ...(was ? { changed: was.fingerprint === fingerprint ? ["turned on"] : changesOf(was, partsOf(name, server)) } : standing.first[name] === fingerprint ? { first: true } : {}),
    ...shownEntry(server),
    fingerprint,
  };
}

/** Why it asks, as the card says it. */
function askReason(server: McpServerConfig, args: Record<string, unknown>): string {
  const does = server.command ? "it starts with KOS and runs outside the sandbox" : "KOS uses its tools and reads what they say";
  const why = args.changed ? "KOS did not make this change" : args.first ? "KOS has no record of your yes to it" : "KOS did not write this entry";
  return `${why}. Approved, ${does}, ${FULL_ACCESS}`;
}

export type ServerStanding = { state: "approved" } | { state: "refused" } | { state: "waiting"; ask?: number } | { state: "unreadable" };

export interface McpGateDeps {
  workspaceRoot: string;
  approvals: ApprovalQueue;
  secrets: SecretsRegistry;
  ownerId: string;
  /** Brings the live servers in line after a yes. */
  reload: () => void;
  report: (message: string) => void;
}

/** The gate the host's servers go through, and the asks it raises. */
export class McpGate {
  /** The asks waiting, by id: each as it was raised, so one altered in the workspace's database approves nothing. */
  private readonly asks = new Map<number, { name: string; server: McpServerConfig; args: string }>();
  /** The tools each server listed last. */
  private readonly lists = new Map<string, ReadonlySet<string>>();
  private readonly listed = (name: string): ReadonlySet<string> | undefined => this.lists.get(name);

  constructor(private readonly deps: McpGateDeps) {
    deps.approvals.onDecided((action) => this.decided(action));
  }

  /** The servers of mcp.json that may start. Each other one that is on is asked about, once. */
  sift(servers: Servers): Servers {
    let standing: Standing;
    try {
      standing = standingOf(this.deps.workspaceRoot);
    } catch (err) {
      // Without the record nothing is known to be approved: none starts, and none is asked about, as no yes could be kept.
      this.deps.report(`no server in mcp.json was started: ${err instanceof Error ? err.message : String(err)}`);
      return {};
    }
    const out: Servers = named();
    const turnedOff: string[] = [];
    const waiting = new Map<string, McpServerConfig>();
    for (const [name, server] of Object.entries(servers)) {
      const fingerprint = serverFingerprint(name, server);
      const approved = standing.approved[name];
      const same = approved?.fingerprint === fingerprint;
      if (server.enabled === false) {
        // Off by any hand is off until the owner turns it on.
        if (same && approved.on) turnedOff.push(name);
        if (same) out[name] = server;
      } else if (same && approved.on) out[name] = { ...withOwnCaches(server), ...(server.command && !server.cwd ? { results: pathHint(name, this.deps.workspaceRoot) } : {}) };
      else if (standing.refused[name] !== fingerprint) waiting.set(name, server);
    }
    if (turnedOff.length) this.keepOff(turnedOff);
    this.ask(waiting, standing);
    return out;
  }

  /** How an entry stands, for Settings. */
  standing(name: string, server: McpServerConfig): ServerStanding {
    const fingerprint = serverFingerprint(name, server);
    try {
      const standing = standingOf(this.deps.workspaceRoot);
      const approved = standing.approved[name];
      if (approved?.fingerprint === fingerprint && (approved.on || server.enabled === false)) return { state: "approved" };
      if (standing.refused[name] === fingerprint) return { state: "refused" };
    } catch {
      return { state: "unreadable" };
    }
    const ask = [...this.asks].find(([, a]) => serverFingerprint(a.name, a.server) === fingerprint)?.[0];
    return { state: "waiting", ...(ask !== undefined ? { ask } : {}) };
  }

  approve(servers: Servers, said?: Said): void {
    approveServers(this.deps.workspaceRoot, servers, { ...(said ? { said } : {}), listed: this.listed });
  }

  forget(name: string): void {
    forgetServer(this.deps.workspaceRoot, name);
  }

  turnOn(name: string): void {
    turnOnServer(this.deps.workspaceRoot, name);
  }

  /**
   * Which of the tools listed ask whatever the entry has them as (mcpmarks.ts),
   * what is known of them kept; `full`, whether there were too many to keep.
   * With no record, or one that cannot be read or written, none is known, and
   * all ask.
   */
  askingTools(name: string, listed: readonly Tool[], server: McpServerConfig): { changed: string[]; fresh: string[]; full?: true } {
    const is = named(Object.fromEntries(listed.map((tool) => [tool.name, toolHash(tool)])));
    this.lists.set(name, new Set(Object.keys(is)));
    const safe = Object.keys(is).filter((tool) => floorFor(server, tool) === "safe");
    const byName = new Set(safe.filter((tool) => Object.hasOwn(server.tools ?? {}, tool)));
    const judge = (was: Approved | undefined): ReturnType<typeof judged> | undefined => was && judged(marksOf(was), is, safe, hasOff(server), byName);
    try {
      const was = standingOf(this.deps.workspaceRoot).approved[name];
      let found = judge(was);
      // Worked out again as it is written: another process may have changed the record since.
      if (was && !isDeepStrictEqual(asKept(found!.marks), asKept(marksOf(was)))) {
        change(this.deps.workspaceRoot, (standing) => {
          const now = standing.approved[name];
          found = judge(now);
          if (now) standing.approved[name] = { ...entryOf(now), ...found!.marks };
        });
      }
      if (!found) return { changed: safe, fresh: [] };
      return { changed: found.changed, fresh: found.fresh, ...(found.marks.full ? { full: true } : {}) };
    } catch (err) {
      this.deps.report(`${name}: what its safe tools were could not be read, so they ask: ${err instanceof Error ? err.message : String(err)}`);
      return { changed: safe, fresh: [] };
    }
  }

  private keepOff(names: string[]): void {
    try {
      change(this.deps.workspaceRoot, (standing) => {
        for (const name of names) if (standing.approved[name]) standing.approved[name].on = false;
      });
    } catch (err) {
      this.deps.report(`which servers are off could not be kept: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private ask(waiting: Map<string, McpServerConfig>, standing: Standing): void {
    const { approvals, secrets, ownerId } = this.deps;
    const wanted = new Map([...waiting].map(([name, server]) => {
      const args = askArgs(name, server, standing);
      return [name, { args, server, stored: secrets.redact(JSON.stringify(args)) }] as const;
    }));
    // One waiting from before, a restart included, stands while it says what would run now; any other is over.
    this.asks.clear();
    for (const action of approvals.pending()) {
      if (action.tool !== SERVER_TRUST) continue;
      const same = [...wanted].find(([, w]) => w.stored === action.args);
      if (!same) {
        approvals.lapse(action.id, "changed");
        continue;
      }
      const [name, { server, stored }] = same;
      this.asks.set(action.id, { name, server, args: stored });
      wanted.delete(name);
    }
    for (const [name, { args, server }] of wanted) {
      const action = approvals.enqueue({
        tool: SERVER_TRUST,
        args,
        riskTier: "risky",
        userId: ownerId,
        owner: true,
        fullAccess: true,
        reason: askReason(server, args),
      });
      this.asks.set(action.id, { name, server, args: action.args });
      this.deps.report(`${name} in mcp.json waits for the owner's yes (#${action.id})`);
    }
  }

  private decided(action: PendingAction): void {
    const asked = this.asks.get(action.id);
    if (action.tool !== SERVER_TRUST || !asked) return;
    this.asks.delete(action.id);
    if (action.status === "expired") return;
    try {
      this.keep(action, asked);
    } catch (err) {
      this.deps.report(`${asked.name}: the owner's word could not be kept, so it stays off: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private keep(action: PendingAction, asked: { name: string; server: McpServerConfig; args: string }): void {
    const { workspaceRoot } = this.deps;
    if (action.status === "denied") {
      change(workspaceRoot, (standing) => void (standing.refused[asked.name] = serverFingerprint(asked.name, asked.server)));
      return;
    }
    if (action.args === asked.args) {
      const now = readMcpConfig(workspaceRoot).servers[asked.name];
      // The yes is to what was asked: another entry by now is left as it is, to wait anew.
      if (now && serverFingerprint(asked.name, now) === serverFingerprint(asked.name, asked.server)) approveServers(workspaceRoot, { [asked.name]: now }, { edited: true, listed: this.listed });
      else change(workspaceRoot, (standing) => void approve(standing, asked.name, asked.server, { edited: true }));
    } else this.deps.report(`${asked.name}: its ask was altered while it waited, so the yes counts for nothing`);
    // What is on disk now is judged again: one changed since it was asked about waits anew.
    this.deps.reload();
  }
}
