import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { FULL_ACCESS, SERVER_TRUST } from "@kos/shared";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";

import type { ApprovalQueue, PendingAction } from "../ops/approvals.js";
import type { SecretsRegistry } from "../secrets/secrets.js";
import { withFileLock } from "../secrets/vaultfs.js";
import { named, parseMcpConfig, readMcpConfig, type McpServerConfig } from "./mcp.js";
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
 * changed, whether the owner has it on, and a hash of each of its safe tools
 * as it was when marked or first seen so.
 */
interface Approved {
  fingerprint: string;
  parts: Record<string, string>;
  on: boolean;
  safe?: Record<string, string>;
}

/** A workspace's servers, by name: those approved, the fingerprint of one the owner said no to, and of those there when KOS first looked. */
interface Standing {
  approved: Record<string, Approved>;
  refused: Record<string, string>;
  first: Record<string, string>;
}

export function serverRecordFile(): string {
  return join(homedir(), ".kos", "servers.json");
}

/** An object's text with its keys in order, so two spellings of one entry are one. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "null";
  return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

const hash = (value: unknown): string => createHash("sha256").update(canonical(value)).digest("hex");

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
const PART_WORDS: Readonly<Record<string, string>> = { command: "command", args: "arguments", url: "address", risk: "what asks", tools: "what asks", untrusted: "what it returns is marked as from outside" };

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

type Kept = Record<string, Standing>;

/** Every workspace's record; an unreadable one throws, never reads as none. */
function readRecord(): Kept {
  const file = serverRecordFile();
  if (!existsSync(file)) return {};
  const kept = JSON.parse(readFileSync(file, "utf8")) as { workspaces?: unknown };
  if (typeof kept !== "object" || kept === null || typeof kept.workspaces !== "object" || kept.workspaces === null) throw new Error(`${file} is not KOS's record of servers`);
  return kept.workspaces as Kept;
}

function write(root: string, standing: Standing): void {
  const file = serverRecordFile();
  const workspaces = { ...readRecord(), [realpathSync(root)]: standing };
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const next = `${file}.${process.pid}.tmp`;
  writeFileSync(next, `${JSON.stringify({ workspaces }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(next, 0o600);
  renameSync(next, file);
}

/** Hold the record while it is read and written back, so the host and the `kos` command never lose each other's change. */
function holding<T>(run: () => T): T {
  const file = serverRecordFile();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  return withFileLock(`${file}.lock`, run);
}

function keptStanding(root: string): Standing | undefined {
  const kept = readRecord()[realpathSync(root)];
  return kept && { approved: named(kept.approved), refused: named(kept.refused), first: named(kept.first) };
}

/** The workspace's record. Its first time, what mcp.json holds is noted as there already, which its asks say, and nothing is approved. */
const standingOf = (root: string): Standing => keptStanding(root) ?? holding(() => keptStanding(root) ?? newStanding(root));

function newStanding(root: string): Standing {
  const first = named(Object.fromEntries(Object.entries(readMcpConfig(root).servers).map(([name, server]) => [name, serverFingerprint(name, server)])));
  const standing = { approved: named<Approved>({}), refused: named<string>({}), first };
  write(root, standing);
  return standing;
}

/** The record changed and written back whole, held from the read to the write. */
function change(root: string, make: (standing: Standing) => void): void {
  holding(() => {
    const standing = keptStanding(root) ?? newStanding(root);
    make(standing);
    write(root, standing);
  });
}

/** The entry approved as it is; what its safe tools were stays known. */
function approvedAs(name: string, server: McpServerConfig, was: Approved | undefined): Approved {
  return { fingerprint: serverFingerprint(name, server), parts: partsOf(name, server), on: server.enabled !== false, ...(was?.safe ? { safe: was.safe } : {}) };
}

/** A tool as the owner marks it: what it says it does, and what it takes. */
const toolHash = (tool: Tool): string => hash([tool.description ?? "", tool.inputSchema]);

/** The owner's own word for these entries, from the dashboard or the `kos` command: given before they are written. */
export function approveServers(root: string, servers: Servers): void {
  change(root, (standing) => {
    for (const [name, server] of Object.entries(servers)) {
      standing.approved[name] = approvedAs(name, server, standing.approved[name]);
      delete standing.refused[name];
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
      } else if (same && approved.on) out[name] = withOwnCaches(server);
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

  approve(servers: Servers): void {
    approveServers(this.deps.workspaceRoot, servers);
  }

  forget(name: string): void {
    forgetServer(this.deps.workspaceRoot, name);
  }

  turnOn(name: string): void {
    turnOnServer(this.deps.workspaceRoot, name);
  }

  /**
   * Which of these safe tools are not as they were marked. One seen safe for
   * the first time is kept as it is now; with the record unreadable none is
   * known, and all ask.
   */
  changedTools(name: string, safe: readonly Tool[]): string[] {
    if (safe.length === 0) return [];
    try {
      const known = named(standingOf(this.deps.workspaceRoot).approved[name]?.safe);
      const fresh = safe.filter((tool) => known[tool.name] === undefined);
      if (fresh.length) this.markTools(name, fresh);
      return safe.filter((tool) => known[tool.name] !== undefined && known[tool.name] !== toolHash(tool)).map((tool) => tool.name);
    } catch (err) {
      this.deps.report(`${name}: what its safe tools were could not be read, so they ask: ${err instanceof Error ? err.message : String(err)}`);
      return safe.map((tool) => tool.name);
    }
  }

  /** The owner's word that these tools are safe, as they are now. */
  markTools(name: string, tools: readonly Tool[]): void {
    if (tools.length === 0) return;
    change(this.deps.workspaceRoot, (standing) => {
      const approved = standing.approved[name];
      if (approved) approved.safe = Object.assign(named(approved.safe), Object.fromEntries(tools.map((tool) => [tool.name, toolHash(tool)])));
    });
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
      change(workspaceRoot, (standing) => {
        standing.approved[asked.name] = approvedAs(asked.name, asked.server, standing.approved[asked.name]);
        delete standing.refused[asked.name];
      });
    } else this.deps.report(`${asked.name}: its ask was altered while it waited, so the yes counts for nothing`);
    // What is on disk now is judged again: one changed since it was asked about waits anew.
    this.deps.reload();
  }
}
