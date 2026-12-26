import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { FULL_ACCESS, SERVER_TRUST } from "@kos/shared";

import type { ApprovalQueue, PendingAction } from "../ops/approvals.js";
import type { SecretsRegistry } from "../secrets/secrets.js";
import { parseMcpConfig, readMcpConfig, type McpServerConfig } from "./mcp.js";

/**
 * Which servers of mcp.json may start: those the owner approved, or KOS
 * wrote on the owner's word, each as it was then.
 *
 * mcp.json is in the workspace, where an approved command may write in the
 * container, and what it names runs beside KOS in no jail. So KOS keeps a
 * fingerprint of each entry in its own home, out of every held program's
 * reach. An entry that is new or changed does not start: it waits on one
 * ask, and a no leaves it off. The entries there when this came are taken
 * as approved, once.
 */

type Servers = Record<string, McpServerConfig>;

/** A workspace's servers, by name: the fingerprint approved, and the one the owner said no to. */
interface Standing {
  approved: Map<string, string>;
  refused: Map<string, string>;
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

/** All of an entry but whether it is on, with its name, which its secrets and its tools' floors go by. */
export function serverFingerprint(name: string, server: McpServerConfig): string {
  // As it reads back from the file, so one approved before it is written matches after.
  const { enabled: _on, ...entry } = parseMcpConfig({ servers: { [name]: server } }).servers[name] ?? {};
  return createHash("sha256").update(canonical([name, entry])).digest("hex");
}

function realRoot(root: string): string {
  return realpathSync(root);
}

type Kept = Record<string, { approved: Record<string, string>; refused: Record<string, string> }>;

/** Every workspace's record; an unreadable one throws, never reads as empty: empty is taken as an upgrade. */
function readRecord(): Kept {
  const file = serverRecordFile();
  if (!existsSync(file)) return {};
  const kept = JSON.parse(readFileSync(file, "utf8")) as { workspaces?: unknown };
  if (typeof kept !== "object" || kept === null || typeof kept.workspaces !== "object" || kept.workspaces === null) throw new Error(`${file} is not KOS's record of servers`);
  return kept.workspaces as Kept;
}

function write(root: string, standing: Standing): Standing {
  const file = serverRecordFile();
  const workspaces = { ...readRecord(), [realRoot(root)]: { approved: Object.fromEntries(standing.approved), refused: Object.fromEntries(standing.refused) } };
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const next = `${file}.${process.pid}.tmp`;
  writeFileSync(next, `${JSON.stringify({ workspaces }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(next, 0o600);
  renameSync(next, file);
  return standing;
}

/** The workspace's record. Its first time, what mcp.json holds now is taken as approved. */
function standingOf(root: string): Standing {
  const kept = readRecord()[realRoot(root)];
  if (kept) return { approved: new Map(Object.entries(kept.approved)), refused: new Map(Object.entries(kept.refused)) };
  const now = Object.entries(readMcpConfig(root).servers).map(([name, server]): [string, string] => [name, serverFingerprint(name, server)]);
  return write(root, { approved: new Map(now), refused: new Map() });
}

/** The owner's own word for these entries, from the dashboard or the `kos` command: given before they are written. */
export function approveServers(root: string, servers: Servers): void {
  const standing = standingOf(root);
  for (const [name, server] of Object.entries(servers)) {
    standing.approved.set(name, serverFingerprint(name, server));
    standing.refused.delete(name);
  }
  write(root, standing);
}

/** A server the owner removed: put back as it was, it asks. */
export function forgetServer(root: string, name: string): void {
  const standing = standingOf(root);
  const known = [standing.approved.delete(name), standing.refused.delete(name)];
  if (known.includes(true)) write(root, standing);
}

/** The owner turned on one they had said no to: it asks again, as a switch shows no command to say yes to. */
export function askServerAgain(root: string, name: string): void {
  const standing = standingOf(root);
  if (standing.refused.delete(name)) write(root, standing);
}

/**
 * The entry with npm's and uv's caches in KOS's own home, where a program a
 * server fetches cannot be swapped by a command: its HOME is the workspace.
 * What its own settings name stands.
 */
function withOwnCaches(server: McpServerConfig): McpServerConfig {
  if (!server.command) return server;
  const at = (name: string): string => join(homedir(), ".kos", "server-cache", name);
  const named = new Set(Object.keys(server.env ?? {}).map((name) => name.toLowerCase()));
  const ours = Object.entries({ npm_config_cache: at("npm"), UV_CACHE_DIR: at("uv"), UV_TOOL_DIR: at("uv-tools"), UV_PYTHON_INSTALL_DIR: at("uv-python") });
  return { ...server, env: { ...Object.fromEntries(ours.filter(([name]) => !named.has(name.toLowerCase()))), ...server.env } };
}

/** An environment or a header by name, its value where the name does not say it is a key. */
function shown(values: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!values) return undefined;
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, /key|token|secret|passw|auth|cookie/i.test(name) && !/^\{\{secret:[^{}]+\}\}$/.test(value) ? "(set, not shown)" : value]));
}

/** What the ask shows: all that decides what would run, and what its tools may do unasked. */
function askArgs(name: string, server: McpServerConfig, changed: boolean): Record<string, unknown> {
  const env = shown(server.env);
  const headers = shown(server.headers);
  return {
    server: name,
    ...(changed ? { changed: true } : {}),
    ...(server.command ? { command: server.command, args: server.args ?? [] } : { url: server.url }),
    ...(env ? { env } : {}),
    ...(headers ? { headers } : {}),
    ...(server.risk === "safe" ? { risk: "safe" } : {}),
    ...(server.tools ? { tools: server.tools } : {}),
    fingerprint: serverFingerprint(name, server),
  };
}

export type ServerStanding = { state: "approved" } | { state: "refused" } | { state: "waiting"; ask?: number };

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
  private readonly asks = new Map<number, { name: string; fingerprint: string; args: string }>();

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
    const out: Servers = {};
    const waiting = new Map<string, McpServerConfig>();
    for (const [name, server] of Object.entries(servers)) {
      const fingerprint = serverFingerprint(name, server);
      if (standing.approved.get(name) === fingerprint) out[name] = withOwnCaches(server);
      else if (server.enabled !== false && standing.refused.get(name) !== fingerprint) waiting.set(name, server);
    }
    this.ask(waiting, standing);
    return out;
  }

  /** How an entry stands, for Settings. */
  standing(name: string, server: McpServerConfig): ServerStanding {
    const fingerprint = serverFingerprint(name, server);
    try {
      const standing = standingOf(this.deps.workspaceRoot);
      if (standing.approved.get(name) === fingerprint) return { state: "approved" };
      if (standing.refused.get(name) === fingerprint) return { state: "refused" };
    } catch {
      // Said where it was sifted.
    }
    const ask = [...this.asks].find(([, a]) => a.fingerprint === fingerprint)?.[0];
    return { state: "waiting", ...(ask !== undefined ? { ask } : {}) };
  }

  approve(servers: Servers): void {
    approveServers(this.deps.workspaceRoot, servers);
  }

  forget(name: string): void {
    forgetServer(this.deps.workspaceRoot, name);
  }

  askAgain(name: string): void {
    askServerAgain(this.deps.workspaceRoot, name);
  }

  private ask(waiting: Map<string, McpServerConfig>, standing: Standing): void {
    const { approvals, secrets, ownerId } = this.deps;
    const wanted = new Map([...waiting].map(([name, server]) => {
      const args = askArgs(name, server, standing.approved.has(name));
      return [name, { args, fingerprint: serverFingerprint(name, server), stored: secrets.redact(JSON.stringify(args)) }] as const;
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
      const [name, { fingerprint, stored }] = same;
      this.asks.set(action.id, { name, fingerprint, args: stored });
      wanted.delete(name);
    }
    for (const [name, { args, fingerprint }] of wanted) {
      const action = approvals.enqueue({
        tool: SERVER_TRUST,
        args,
        riskTier: "risky",
        userId: ownerId,
        owner: true,
        fullAccess: true,
        reason: waiting.get(name)!.command
          ? `KOS did not write this entry. Approved, it starts with KOS and runs outside the sandbox, ${FULL_ACCESS}`
          : `KOS did not write this entry. Approved, KOS uses its tools and reads what they say, ${FULL_ACCESS}`,
      });
      this.asks.set(action.id, { name, fingerprint, args: action.args });
      this.deps.report(`${name}: new or changed in mcp.json, so it waits for the owner's yes (#${action.id})`);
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

  private keep(action: PendingAction, asked: { name: string; fingerprint: string; args: string }): void {
    const standing = standingOf(this.deps.workspaceRoot);
    if (action.status === "denied") {
      standing.refused.set(asked.name, asked.fingerprint);
      write(this.deps.workspaceRoot, standing);
      return;
    }
    if (action.args === asked.args) {
      standing.approved.set(asked.name, asked.fingerprint);
      standing.refused.delete(asked.name);
      write(this.deps.workspaceRoot, standing);
    } else this.deps.report(`${asked.name}: its ask was altered while it waited, so the yes counts for nothing`);
    // What is on disk now is judged again: one changed since it was asked about waits anew.
    this.deps.reload();
  }
}
