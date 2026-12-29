import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpError, type Tool } from "@modelcontextprotocol/sdk/types.js";
import type { FetchLike, Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

import { turnStop } from "../kernel/caller.js";
import type { ToolDef } from "../models/types.js";
import type { KosModule, ModuleContext } from "../modules/loader.js";
import { resolvePath } from "../jail/resolvePath.js";
import { HeldServer } from "./heldserver.js";
import { earlierCopy, readyPlaces, serverEnv, serverPlaces, startFolder } from "./mcpfolder.js";
import { PlaceMoved, type KeptPlaces } from "./mcpnamed.js";
import { Printed } from "./printed.js";
import type { McpGate } from "./mcpgate.js";
import { toolHash } from "./mcphash.js";
import { isKeyName } from "./mcpmask.js";
import { NoSecret, NotUp, patientFetch, Stopped, TooManyRequests, wasCut, whyNot } from "./mcphttp.js";
import { walledServer, type ServerJail } from "./mcpwall.js";
import { callOn, closeLink, comesBack, exitOf, isGone, listAgain, lostSession, mayBeDone, openLink, sameTool, sessionGone, ToolChanged, waitBefore, WAITS, type Link, type Waits } from "./mcplink.js";
import { childEnv } from "../sandbox/env.js";
import { readyJail, WallUnsure } from "../sandbox/jail.js";
import { Refusals } from "../sandbox/refused.js";
import { hasSecretRef, hostAllowed, placeSecrets, secretsNamed, type SecretSlots } from "../secrets/inject.js";
import { addressOf } from "../secrets/records.js";
import type { SecretsRegistry } from "../secrets/secrets.js";
import { withoutQueries } from "../secrets/scrub.js";
import { writeAtomic } from "../secrets/vaultfs.js";
import { fenced } from "../context/shelf.js";
import { beyondAutoByName } from "../risk/beyondauto.js";
import type { RiskTier, ToolRisk } from "../risk/tiers.js";

/**
 * Tools from MCP servers, offered like any other.
 *
 * A server is named in `mcp.json` at the workspace root, in the shape Claude
 * Code uses so a config written for one works for the other. Each tool the
 * server lists is registered as `mcp.<server>.<tool>`, with the server's
 * description and input schema, and a call goes straight through. Both
 * engines read the one registry, so a tool from a server works wherever any
 * other tool does.
 *
 * Risk: a server is somebody else's code, so its tools are `risky` unless the
 * owner says `"risk": "safe"` for that server. The harness classifies; the
 * server does not get a vote.
 *
 * Secrets: `{{secret:NAME}}` in a server's env, headers or url query string is
 * substituted at connect time and never written to a log, for a secret the
 * owner bound to that server, at the address it was bound at (the vault's
 * `use.mcp`, or `KOS_SECRET_<NAME>_MCP` in the env file); anywhere else in its
 * config (command, args, cwd) it is refused, as is a secret bound to hosts the
 * server's url is not on. A stdio server has no host, so it cannot take a
 * host-bound secret. The config file itself holds only the reference. A
 * server given a secret over HTTP is never followed through a redirect. A
 * call to one of its tools is an ordinary call, which declares no slot, so it
 * carries no secret.
 *
 * Isolation: a server that fails to start or list its tools is reported and
 * skipped. It is not a reason for the rest of the toolkit, or the host, to
 * fail.
 */

export const MCP_CONFIG_FILE = "mcp.json";

/** What the owner lets a server's tool do: `off`, KOS is not told of it and no call of it is made; else asked about or not. */
export type ToolFloor = "off" | Extract<RiskTier, "safe" | "risky">;
const isFloor = (value: unknown): value is ToolFloor => value === "off" || value === "safe" || value === "risky";

export interface McpServerConfig {
  /** Spawned over stdio. Mutually exclusive with `url`. */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  /** Reached over streamable HTTP. Mutually exclusive with `command`. */
  url?: string;
  headers?: Record<string, string>;
  /** Off without deleting it. Default on. */
  enabled?: boolean;
  /** Where a stdio server runs, from the workspace root; a folder of KOS's own when not said (mcpfolder.ts). */
  cwd?: string;
  /** A command that runs outside KOS's sandbox (mcpwall.ts), for one that needs more than its entry can name: an app, Docker. Default in it. */
  outside?: boolean;
  /** Floor for every tool this server provides. Default risky. */
  risk?: Extract<RiskTier, "safe" | "risky">;
  /** Project slugs the server's tools are for; they exist only in those projects' conversations. */
  projects?: string[];
  /**
   * A floor per tool, overriding the server default.
   *
   * A key is the tool's own name (navigate, click), or a glob over it
   * (browser_*, *_get). This is how a browser becomes usable without a tap
   * per action: read-only tools (navigate, snapshot, find) are made safe
   * while the ones that change the page (click, type, fill_form) stay risky.
   * The owner writes these; the harness never guesses a tool is safe. Safe
   * is for the tool as it was when first seen so (mcpgate.ts): described
   * otherwise, or taking other inputs, it asks again. Off is by name,
   * whatever the tool becomes; in the file it is written as `offInFile` has it.
   */
  tools?: Record<string, ToolFloor>;
  /**
   * What the server's tools return is outside text (mail, documents, pages):
   * each result is fenced as untrusted, so nothing in it reads as the
   * owner's words or as instructions.
   */
  untrusted?: boolean;
  /**
   * The whole risk of each of the server's tools, for a server KOS itself
   * configures and knows tool by tool (Google): it replaces the floors above.
   * Code only, never read from mcp.json.
   */
  risks?: (tool: string) => ToolRisk;
  /** What a result says, rewritten before the model reads it. Code only. */
  results?: (text: string) => string;
  /**
   * Connected for KOS's own calls (`call`) alone: none of its tools is
   * registered, so the model never sees or calls them. A connected
   * account's server is one: KOS offers its own tools over it. Code only.
   */
  hidden?: boolean;
  /** Why it is not to be started: what its status then says. Code only. */
  refused?: string;
  /** What the owner may have to do for it, said on its row; one that changed starts nothing over. Code only. */
  note?: string;
  /** The sandbox holds it, so what it says it was refused is the sandbox's doing (heldserver.ts). Code only. */
  held?: boolean;
  /** The owner's, from mcp.json: it has a home of its own, and the sandbox around it unless `outside`. Set by the gate alone, never read from the file. */
  own?: boolean;
  /** Where what its entry names led at the owner's yes: it does not start where one leads elsewhere. Set by the gate alone. */
  places?: KeptPlaces | undefined;
  /** Brought by a module or an account rather than mcp.json: a vault secret bound to a server of that file by this name is not its. Code only. */
  module?: boolean;
  /** Undoes what jailing the server put in place: called once it is dropped, or at once when this config is not the one brought up. */
  release?: () => unknown;
}

export interface McpConfig {
  servers: Record<string, McpServerConfig>;
}

/** A map by a name somebody else chose: `constructor` is in it only when it was put there. */
export const named = <T>(from?: Record<string, T>): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, from);

/** Read and validate the config, or an empty one where there is no file. */
export function readMcpConfig(workspaceRoot: string): McpConfig {
  const path = resolvePath(workspaceRoot, MCP_CONFIG_FILE);
  if (!existsSync(path)) return { servers: {} };
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  return parseMcpConfig(raw);
}

/** The names mcp.json has an entry for; undefined where it does not say, not there or with no list of them. */
export function serverNames(workspaceRoot: string): string[] | undefined {
  const path = resolvePath(workspaceRoot, MCP_CONFIG_FILE);
  if (!existsSync(path)) return undefined;
  const raw = JSON.parse(readFileSync(path, "utf8")) as { servers?: unknown; mcpServers?: unknown } | null;
  const servers = raw?.servers ?? raw?.mcpServers;
  return typeof servers === "object" && servers !== null && !Array.isArray(servers) ? Object.keys(servers) : undefined;
}

export function parseMcpConfig(raw: unknown): McpConfig {
  if (typeof raw !== "object" || raw === null) return { servers: {} };
  // Ours is `servers`; Claude Code's is `mcpServers`, and a block copied
  // from a README is in that shape, so both are read.
  const shaped = raw as { servers?: unknown; mcpServers?: unknown };
  const servers = shaped.servers ?? shaped.mcpServers;
  if (typeof servers !== "object" || servers === null) return { servers: {} };
  const out = named<McpServerConfig>();
  for (const [name, value] of Object.entries(servers as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) continue;
    const v = value as Record<string, unknown>;
    const entry: McpServerConfig = {};
    if (typeof v["command"] === "string" && v["command"].trim()) entry.command = v["command"].trim();
    if (Array.isArray(v["args"])) entry.args = v["args"].filter((a): a is string => typeof a === "string");
    if (isStringMap(v["env"])) entry.env = v["env"];
    if (typeof v["cwd"] === "string" && v["cwd"].trim() && entry.command) entry.cwd = v["cwd"].trim();
    if (typeof v["url"] === "string" && v["url"].trim()) entry.url = v["url"].trim();
    if (isStringMap(v["headers"])) entry.headers = v["headers"];
    if (typeof v["enabled"] === "boolean") entry.enabled = v["enabled"];
    if (v["risk"] === "safe" || v["risk"] === "risky") entry.risk = v["risk"];
    if (v["untrusted"] === true) entry.untrusted = true;
    if (v["outside"] === true && entry.command) entry.outside = true;
    const floors = named<ToolFloor>();
    if (typeof v["tools"] === "object" && v["tools"] !== null) {
      for (const [tool, floor] of Object.entries(v["tools"] as Record<string, unknown>)) if (isFloor(floor)) floors[tool] = floor;
    }
    if (Array.isArray(v["off"])) for (const tool of v["off"]) if (typeof tool === "string") floors[tool] = "off";
    if (Object.keys(floors).length) entry.tools = floors;
    // One transport or the other. Neither is a typo, both is a contradiction.
    if ((entry.command === undefined) === (entry.url === undefined)) continue;
    out[name] = entry;
  }
  return { servers: out };
}

/**
 * Servers from pasted JSON: a whole config in either shape, or, given a
 * name, one server's entry on its own. What comes back is only what parsed
 * as a server, so a paste with no transport in it is an empty answer. One
 * at an address says what somebody else's program chose to, so it is outside
 * text unless the entry says `untrusted: false`; a command is one the owner runs.
 * None is let out of the sandbox by what was pasted: that is said apart.
 */
export function serversFromJson(raw: unknown, name?: string): Record<string, McpServerConfig> {
  if (typeof raw !== "object" || raw === null) return {};
  const shaped = raw as { servers?: unknown; mcpServers?: unknown };
  const given = shaped.servers ?? shaped.mcpServers ?? (name ? { [name]: raw } : {});
  const { servers } = parseMcpConfig({ servers: given });
  for (const [at, server] of Object.entries(servers)) {
    delete server.outside;
    if (server.url && (given as Record<string, { untrusted?: unknown }>)[at]?.untrusted !== false) server.untrusted = true;
  }
  return servers;
}

/**
 * An entry as the file has it: its off tools listed in `off`, and first in
 * `tools` as asking. A KOS from before `off` reads `tools` alone and drops a
 * word it does not know, so "off" there would leave the tool to a glob or a
 * server that is safe.
 */
function offInFile(server: McpServerConfig): Record<string, unknown> {
  const all = Object.entries(server.tools ?? {});
  const off = all.filter(([, floor]) => floor === "off").map(([tool]) => tool);
  if (off.length === 0) return { ...server };
  return { ...server, tools: named(Object.fromEntries([...off.map((tool) => [tool, "risky"]), ...all.filter(([, floor]) => floor !== "off")])), off };
}

/** What KOS reads of an entry; the rest of it is somebody else's, and kept. */
const OURS = new Set(["command", "args", "env", "cwd", "url", "headers", "enabled", "risk", "untrusted", "outside", "tools", "off"]);

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * These entries set in the file, or taken out, and all else in it as it was:
 * its shape, what KOS cannot read, and the fields of an entry that KOS does
 * not know, unless the entry is of another program or address by now. The
 * file is whole at every moment, the old or the new.
 */
function writeServers(workspaceRoot: string, changes: Record<string, McpServerConfig | undefined>): void {
  const path = resolvePath(workspaceRoot, MCP_CONFIG_FILE);
  const there = existsSync(path);
  const read = there ? (JSON.parse(readFileSync(path, "utf8")) as unknown) : {};
  const file = isMap(read) ? read : {};
  const shape = (file["servers"] ?? undefined) === undefined && isMap(file["mcpServers"]) ? "mcpServers" : "servers";
  const servers = named(isMap(file[shape]) ? file[shape] : {});
  const were = parseMcpConfig(file).servers;
  for (const [name, server] of Object.entries(changes)) {
    if (!server) {
      delete servers[name];
      continue;
    }
    const was = servers[name];
    const same = isMap(was) && were[name]?.command === server.command && were[name]?.url === server.url;
    servers[name] = { ...(same ? Object.fromEntries(Object.entries(was).filter(([field]) => !OURS.has(field))) : {}), ...offInFile(server) };
  }
  writeAtomic(path, `${JSON.stringify({ ...file, [shape]: servers }, null, 2)}\n`, dirname(path), there ? statSync(path).mode & 0o777 : 0o644);
}

/** Add or replace servers by name; the file is left alone where it says the same already. Returns the names given. */
export function upsertMcpServers(workspaceRoot: string, servers: Record<string, McpServerConfig>): string[] {
  const were = readMcpConfig(workspaceRoot).servers;
  // By their text, as the order of an entry's globs counts.
  const other = Object.entries(servers).filter(([name, server]) => !were[name] || JSON.stringify(were[name]) !== JSON.stringify(server));
  if (other.length) writeServers(workspaceRoot, named(Object.fromEntries(other)));
  return Object.keys(servers);
}

/** Take a server out of the file. False when it was not there. */
export function removeMcpServer(workspaceRoot: string, name: string): boolean {
  if (!(name in readMcpConfig(workspaceRoot).servers)) return false;
  writeServers(workspaceRoot, named({ [name]: undefined }));
  return true;
}

/** Switch a server on or off in the file, keeping its entry. False when it was not there. */
export function setMcpServerEnabled(workspaceRoot: string, name: string, enabled: boolean): boolean {
  const server = readMcpConfig(workspaceRoot).servers[name];
  if (!server) return false;
  writeServers(workspaceRoot, named({ [name]: { ...server, enabled } }));
  return true;
}

function isStringMap(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.values(value as Record<string, unknown>).every((x) => typeof x === "string")
  );
}

/** A name reduced to what a tool name of KOS's may hold: the server's `Send-Mail` and `send_mail` are one tool. */
const folded = (name: string): string => name.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");

/** Whether an entry that is off, a name or a glob, is about this tool: by the server's name for it or by KOS's. */
function offCovers(entry: string, tool: string): boolean {
  if (!entry.includes("*")) return folded(entry) === folded(tool);
  const loose = entry.toLowerCase().replace(/[^a-z0-9_*]+/g, "_");
  return [entry, loose].some((glob) => globMatch(glob, tool) || globMatch(glob, folded(tool)));
}

/** An entry's off tools, by name or glob. */
const offIn = (server: McpServerConfig | undefined): string[] => Object.entries(server?.tools ?? {}).filter(([, floor]) => floor === "off").map(([tool]) => tool);

/** Match a glob (only * is special) against a tool name. */
function globMatch(pattern: string, name: string): boolean {
  const re = new RegExp(
    `^${pattern.split("*").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`,
  );
  return re.test(name);
}

/**
 * The floor for one of a server's tools.
 *
 * An exact name wins over a glob, a glob over the server default, the server
 * default over the built-in risky. Globs are tried in the order the owner
 * wrote them, so a specific one can precede a catch-all; one that is off
 * goes before them all. A tool is off too when its name is KOS's name for one
 * that is: a server that lists `Send-Mail` for `send_mail` has not renamed it.
 * A tool whose own name holds a `*` is never safe: said of it by name, that
 * would be said of every tool the name matches.
 */
export function floorFor(server: McpServerConfig, toolName: string): ToolFloor {
  const floor = floorOf(server, toolName);
  return floor === "safe" && toolName.includes("*") ? "risky" : floor;
}

function floorOf(server: McpServerConfig, toolName: string): ToolFloor {
  const fallback = server.risk ?? "risky";
  const tools = server.tools;
  if (!tools) return fallback;
  // The server names its tools: `constructor` is on every object, and is no floor of the owner's.
  const off = offIn(server).filter((entry) => offCovers(entry, toolName));
  if (off.some((entry) => !entry.includes("*"))) return "off";
  if (Object.hasOwn(tools, toolName)) return tools[toolName]!;
  if (off.length) return "off";
  return Object.entries(tools).find(([pattern]) => pattern.includes("*") && globMatch(pattern, toolName))?.[1] ?? fallback;
}

/** Whether a tool would run unasked but for what the entry says of it by name: one still new may be there as asking. */
function safeAside(server: McpServerConfig, tool: string): boolean {
  const floor = floorFor(server, tool);
  if (floor !== "risky" || !Object.hasOwn(server.tools ?? {}, tool)) return floor === "safe";
  const { [tool]: _own, ...tools } = server.tools!;
  return floorFor({ ...server, tools }, tool) === "safe";
}

/** Whether a tool nobody has seen yet could run unasked: the whole server is safe, or a glob is. */
export const safeAhead = (server: McpServerConfig): boolean => server.risk === "safe" || Object.entries(server.tools ?? {}).some(([pattern, floor]) => floor === "safe" && pattern.includes("*"));

/** The entry with nothing safe in it: each of its tools asks, and any it adds; one that is off stays off. */
export function allAsking(server: McpServerConfig): McpServerConfig {
  const { risk: _risk, tools, ...rest } = server;
  const off = offIn({ tools: tools ?? {} });
  return off.length ? { ...rest, tools: named(Object.fromEntries(off.map((tool) => [tool, "off"]))) } : rest;
}

/** An entry with nothing said of these tools by name. */
export function withoutFloors(server: McpServerConfig, names: readonly string[]): McpServerConfig {
  const { tools, ...rest } = server;
  const kept = Object.entries(tools ?? {}).filter(([tool]) => !names.includes(tool));
  return kept.length ? { ...rest, tools: named(Object.fromEntries(kept)) } : rest;
}

/** What a call of a tool that is off is told. */
export const TOOL_OFF = "The owner turned this tool off, so nothing was sent. Go on without it, or say it is off.";

/** An entry with these tools' floors set, each by its own name; none is written where the rest of the entry already gives it. */
export function withFloors(server: McpServerConfig, floors: NonNullable<McpServerConfig["tools"]>): McpServerConfig {
  const { tools: was, ...rest } = server;
  const tools = named(was);
  // Off last: of two names for one tool, the one that is off holds.
  for (const [tool, floor] of Object.entries(floors).sort(([, a], [, b]) => Number(a === "off") - Number(b === "off"))) {
    delete tools[tool];
    if (floor !== "off") for (const entry of offIn({ tools })) if (!entry.includes("*") && offCovers(entry, tool)) delete tools[entry];
    if (floorFor({ ...rest, tools }, tool) !== floor) tools[tool] = floor;
  }
  return Object.keys(tools).length ? { ...rest, tools } : rest;
}

/** The off tools of an entry that its server does not list now, each by its own name; a glob names none. */
export const offUnlisted = (server: McpServerConfig, listed: readonly string[]): string[] => offIn(server).filter((entry) => !entry.includes("*") && !listed.some((tool) => offCovers(entry, tool)));

/** Whether any tool of the entry is off. */
export const hasOff = (server: McpServerConfig): boolean => offIn(server).length > 0;

/** Entries added over those there: the off tools of an entry they replace stay off, but for those the new one names. */
export function keepingOff(given: McpConfig["servers"], were: McpConfig["servers"]): McpConfig["servers"] {
  return named(
    Object.fromEntries(
      Object.entries(given).map(([name, server]) => {
        const says = Object.keys(server.tools ?? {});
        const kept = offIn(were[name]).filter((entry) => !says.some((own) => own === entry || (!own.includes("*") && !entry.includes("*") && offCovers(entry, own))));
        return [name, kept.length ? { ...server, tools: named({ ...server.tools, ...Object.fromEntries(kept.map((tool) => [tool, "off" as const])) }) } : server];
      }),
    ),
  );
}

/** A result as the model reads it: rewritten as the server's config says, then fenced when its text is from outside. */
function readable(name: string, server: McpServerConfig, text: string): string {
  const said = server.results ? server.results(text) : text;
  return server.untrusted && said ? fenced(name, said) : said;
}

/** Why a call failed, as the model reads it: what the server may have written in it is fenced as its answers are. */
function failure(name: string, server: McpServerConfig, err: unknown): string {
  const text = withoutQueries(err instanceof Error ? err.message : String(err));
  const own = err instanceof TooManyRequests || err instanceof NoSecret || err instanceof ToolChanged;
  const unsure = mayBeDone(err);
  return `${own ? text : readable(name, server, text)}${unsure ? `\n${unsure}` : ""}`;
}

/** Work others wait on too, waited on until this turn is stopped. */
async function orStopped<T>(work: Promise<T>): Promise<T> {
  const stop = turnStop.getStore();
  if (!stop) return work;
  if (stop.aborted) {
    work.catch(() => undefined);
    throw new Error("stopped");
  }
  const over = new AbortController();
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => stop.addEventListener("abort", () => reject(new Error("stopped")), { signal: over.signal }))]);
  } finally {
    over.abort();
  }
}

/** A call whose failure, a transport's included, carries no address's query: it reaches the model and the logs. */
async function queryless<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    throw new Error(withoutQueries(err instanceof Error ? err.message : String(err)));
  }
}

/** What a run nobody attends is told of the servers whose tools it has not. */
export function serversAbsentNote(absent: readonly { name: string; locked: boolean }[]): string | undefined {
  if (!absent.length) return undefined;
  const names = absent.map(({ name, locked }) => (locked ? `${name} (the vault is locked)` : name)).join(", ");
  return `## Servers not connected\nTheir tools are missing from this run: ${names}. If the job needs one, say it was not done and why. Do not report that there was nothing.`;
}

/** `mcp.<server>.<tool>`, each part reduced to what a tool name may hold. */
export function mcpToolName(server: string, tool: string): string {
  return `mcp.${folded(server)}.${folded(tool)}`;
}

/** The pictures a call produced, kept as pictures for a model that can look. */
export function imagesIn(content: unknown): { mediaType: string; data: string }[] {
  if (!Array.isArray(content)) return [];
  const out: { mediaType: string; data: string }[] = [];
  for (const block of content) {
    const b = block as { type?: string; data?: string; mimeType?: string };
    if (b.type === "image" && typeof b.data === "string" && b.data && typeof b.mimeType === "string") out.push({ mediaType: b.mimeType, data: b.data });
  }
  return out;
}

/** What a call produced, as text the model can read. */
export function renderContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      const b = block as { type?: string; text?: string; mimeType?: string; resource?: { uri?: string; text?: string } };
      if (b.type === "text") return b.text ?? "";
      if (b.type === "image") return b.mimeType ? `[image ${b.mimeType}]` : "[image]";
      if (b.type === "resource") return b.resource?.text ?? `[resource ${b.resource?.uri ?? ""}]`;
      return `[${b.type ?? "content"}]`;
    })
    .filter((s) => s !== "")
    .join("\n");
}

/**
 * Where a server's settings may carry a secret: its env, its headers and its
 * url's query, for a secret the owner bound to this server. The vault's
 * binding goes by the address the server had when it was made; the env
 * file's by name, and by the secret's hosts when it has any. Bound is the
 * owner's yes to this server's start, whoever is there.
 */
function slotsFor(name: string, module: boolean): SecretSlots {
  return {
    paths: ["env.*", "headers.*", "url"],
    urls: ["url"],
    bound: true,
    host: (settings) => (typeof settings["url"] === "string" ? hostOfUrl(settings["url"]) : undefined),
    admit: (secret, settings, secrets) => {
      const mine = name.toLowerCase();
      const binding = module ? undefined : secrets.boundServers(secret).find((s) => s.name === mine);
      const at = typeof settings["url"] === "string" ? addressOf(settings["url"]) : undefined;
      if (binding && binding.at === at) return undefined;
      if (!secrets.serversOf(secret)?.includes(mine)) {
        if (binding) return `Secret ${secret} is for ${name} at ${binding.at ?? "its command"}, not at ${at ?? "a command"}. The owner sets its token again in Settings, Extensions.`;
        return `Secret ${secret} is not bound to MCP server ${name}. The owner binds it in Settings, Secrets, under Where KOS may use it.`;
      }
      const hosts = secrets.hostsOf(secret);
      if (!hosts) return undefined;
      const host = typeof settings["url"] === "string" ? hostOfUrl(settings["url"]) : undefined;
      if (!host) return `Secret ${secret} is bound to hosts, and a stdio server has none, so it cannot take it.`;
      return hostAllowed(host, hosts) ? undefined : `Secret ${secret} may be sent only to ${hosts.join(", ")}, not ${host}.`;
    },
  };
}

/** What a server is started or reached with, its secrets in place. */
export interface McpSettings {
  env: Record<string, string>;
  headers: Record<string, string>;
  url?: string;
  /** A secret went into these settings, so the connection follows no redirect. */
  holdsSecret: boolean;
}

/** A server's settings with their secrets in place; a throw saying why, for a secret placed where it may not go. */
export function mcpSettings(name: string, server: McpServerConfig, secrets: SecretsRegistry): McpSettings {
  const given = {
    env: server.env ?? {},
    headers: server.headers ?? {},
    ...(server.url ? { url: server.url } : {}),
    ...(server.command ? { command: server.command } : {}),
    ...(server.args ? { args: server.args } : {}),
    ...(server.cwd ? { cwd: server.cwd } : {}),
  };
  const lost = secretsNamed(given).find((secret) => !secrets.has(secret));
  if (lost) throw new NoSecret(secrets.attached()?.status().state === "locked" ? "vault locked" : "no token", `There is no secret named ${lost} now. Nothing was sent.`);
  const placed = placeSecrets(`MCP server ${name}`, given, slotsFor(name, server.module === true), secrets);
  if ("refused" in placed) throw new NoSecret("its token is not for this server", placed.refused);
  const { env, headers, url } = placed.input as { env: Record<string, string>; headers: Record<string, string>; url?: string };
  return { env, headers, ...(url ? { url } : {}), holdsSecret: hasSecretRef(given) };
}

/** A fetch that will not follow a redirect: a secret header must not reach a host nobody bound it to. */
export const unredirectedFetch: FetchLike = (url, init) => fetch(url, { ...init, redirect: "error" });

function hostOfUrl(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

export interface McpModuleOptions {
  workspaceRoot: string;
  secrets: SecretsRegistry;
  /** Where to read servers from. Defaults to mcp.json in the workspace. */
  config?: () => McpConfig;
  /**
   * How to reach a server. Defaults to stdio or streamable HTTP as the config
   * says; a test supplies an in-memory transport here instead of spawning.
   */
  transportFor?: (name: string, server: McpServerConfig) => Transport | undefined;
  /** Where a failed server is reported. Defaults to the console. */
  report?: (message: string) => void;
  /** What lets an entry of mcp.json start; `config` sifts by it. */
  gate?: McpGate;
  /** The sandbox its own servers run in; a test's. */
  jail?: ServerJail;
  /** Told of the tools the owner has off, by their registered names, each time an entry is read or its tools are listed. */
  turnedOff?: (tools: readonly string[]) => void;
  /** The waits between tries of a server that is not there; a test's are short. */
  waits?: Waits;
  /** The longest `ready` waits; a test's is short. */
  readyMs?: number;
}

/** Up this long, a server counts as well again: its next failure is tried from the shortest wait. */
const STEADY_MS = 60_000;
/** How long after a server says its tools changed they are looked at. */
const RELIST_MS = 1_000;
/** The longest work that wants the servers waits for them as KOS starts. */
const READY_MS = 60_000;
const READY_LOOK_MS = 50;
/** So soon after a failed start that KOS tries again by itself, a call is told of it rather than starting the server once more. */
const JUST_FAILED_MS = 15_000;

/** Where the owner lets a server out of the sandbox. */
const SERVER_SETTINGS = "see Settings, Extensions, MCP servers";

/** The entry as a change in it is noticed. */
const specOf = ({ note: _, ...server }: McpServerConfig): string => JSON.stringify(server);

/** One wanted server: its entry, its connection while there is one, and what is under way to have one. */
interface Slot {
  server: McpServerConfig;
  /** The config it was brought up with, so a changed one is noticed. */
  spec: string;
  link?: Link;
  /** What its secrets came to as it was last connected to, hashed, so one changed or taken away is noticed. */
  sent?: string | undefined;
  /** When the connection was made. */
  since: number;
  /** Ends a connection being made, once the server is no longer wanted so. */
  end: AbortController;
  coming?: Promise<Link> | undefined;
  /** The tries that failed since it was last up for a while, and the next one. */
  tries: number;
  retry?: NodeJS.Timeout | undefined;
  /** The last start, where it failed: when, and why. */
  failed?: { at: number; why: NotUp } | undefined;
  /** Its tools changed and are to be looked at; and that look, which a call waits for. */
  due: boolean;
  look?: Promise<void>;
  /** Its tools as the registry has them, and what they were made from: the same again is left as it is. */
  registered: string[];
  offered?: string | undefined;
}

/** One of a server's tools by its own name, with what the server says it does; `is`, its hash, by which it is marked Safe. */
export interface McpOffer {
  name: string;
  is: string;
  description?: string;
}

/**
 * `tools`: as registered (`mcp.mail.send`); `offers`: as the server names
 * them, which its floors go by; `changed`: its safe tools that are not as
 * they were marked, so they ask; `fresh`: those that came while a tool of it
 * was off, which ask until the owner sets them; `full`: it named more tools than KOS keeps, so new ones ask; `error`: why it is not connected, in a few
 * words; `retryAt`: when it is tried again by itself;
 * `note`: what its last start set aside.
 */
export type McpStatus = Record<string, { connected: boolean; tools: string[]; offers?: McpOffer[]; changed?: string[]; fresh?: string[]; full?: true; error?: string; retryAt?: number; note?: string }>;

/** How a server stands for a chat's use: its tools by its own part of their names, the projects it is kept to. `asking`: it waits for the owner's yes. */
export interface ServerReach {
  name: string;
  state: "up" | "starting" | "down" | "locked" | "asking";
  tools: string[];
  projects?: string[];
  /** What it returns is outside text (`untrusted`). */
  outside?: boolean;
}

/** The MCP module, which can also be told that the set of servers changed. */
export interface McpModule extends KosModule {
  /** The live set brought in line with the config; `again` names those to start over though their entries stand (a tool marked again). */
  reload(again?: readonly string[]): Promise<McpStatus>;
  status(): McpStatus;
  /** The last lines one that is not connected printed, for the owner's eyes in its sheet: its own words, never for the model, a log or an error. */
  printed(name: string): string | undefined;
  /** No server is connecting, and the vault their tokens are in is not locked; a minute at most. */
  ready(): Promise<void>;
  /**
   * Done once a server that is wanted is up, started if need be: one start,
   * whoever asks, and none just after one that failed. Throws NotUp, why it
   * did not start or that it took over a minute, when the start goes on for
   * the next to ask; the server's own words are in its status alone.
   */
  up(name: string): Promise<void>;
  /** The servers that are wanted and have no tools here, as they never were up: by name, and whether for the vault. KOS's own are not among them. */
  absent(): { name: string; locked: boolean }[];
  /** The servers a chat may use, or could were they up; none that is off, nor one KOS reads for its own tools. */
  reach(): ServerReach[];
  /** The owner's word on each entry of mcp.json; none for a module made without one. */
  readonly gate?: McpGate;
  /** Whether a tool, by its registered name, is one the owner turned off, its server up or not. */
  off(tool: string): boolean;
  /**
   * Call one of a server's tools from KOS itself, outside any turn: no
   * floor, no approval, no audit. For the kernel's own housekeeping of a
   * server it manages (the browser's viewport), never for the model.
   */
  call(server: string, tool: string, args: Record<string, unknown>): Promise<string>;
}

/**
 * The module, plus a way to close what it opened.
 *
 * A stdio server is a child process that must not outlive the host, so the
 * module deactivates by closing every connection it opened.
 */
export function createMcpModule(options: McpModuleOptions): McpModule {
  const say = options.report ?? ((m: string) => console.error(`[mcp] ${m}`));
  // A server's own words can carry a sign-in address, with the app's client id and the owner's address in its query, or the token it was sent.
  const report = (m: string): void => say(options.secrets.scrub(withoutQueries(m)));
  /** What each last started printed, for its sheet. */
  const prints = new Map<string, () => string | undefined>();
  const heard = (name: string, server: McpServerConfig, transport: StdioClientTransport): Transport => {
    const printed = new Printed();
    const keys = Object.entries(server.env ?? {}).flatMap(([setting, value]) => (isKeyName(setting) && value.length > 5 ? [value] : []));
    const scrub = (text: string): string => options.secrets.scrub(withoutQueries(keys.reduce((left, key) => left.replaceAll(key, "[hidden]"), text)));
    transport.stderr!.on("data", (chunk: Buffer) => printed.hear(chunk));
    prints.set(name, () => (transport instanceof HeldServer && transport.notRun ? undefined : printed.last(scrub)));
    return transport;
  };
  const transportFor = (name: string, server: McpServerConfig): Transport => {
    const supplied = options.transportFor?.(name, server);
    if (supplied) return supplied;
    const { env, headers, url, holdsSecret } = mcpSettings(name, server, options.secrets);
    if (server.command) {
      const places = serverPlaces(name, options.workspaceRoot);
      // First, as what comes back to its folder is for the start to look through.
      if (server.own) readyPlaces(places, server, options.workspaceRoot);
      const cwd = startFolder(name, server, options.workspaceRoot, (note) => notes.set(name, note));
      // Else the system says the program is missing, whichever of the two is.
      if (!existsSync(cwd)) throw new Error(`the folder it starts in, ${server.cwd}, is not here`);
      // The same hygiene as any child KOS spawns: an allow-list of host
      // variables, no program from the workspace, and only this server's own
      // settings on top, secrets already substituted.
      const base = childEnv({ home: options.workspaceRoot }, server.own ? {} : env);
      if (!server.own) return new (server.held ? HeldServer : StdioClientTransport)({ command: server.command, args: server.args ?? [], env: base, cwd, stderr: "ignore" });
      const earlier = earlierCopy(places);
      kept.set(name, earlier && `an earlier copy of its data is in ${earlier}`);
      // Outside, the system's own temp: a browser's socket has no room for a longer path.
      const temp: Record<string, string> = server.outside ? {} : { TMPDIR: places.tmp, TEMP: places.tmp, TMP: places.tmp };
      const own = serverEnv(name, server, options.workspaceRoot, { ...base, HOME: places.home, USERPROFILE: places.home, ...temp, ...env });
      if (server.outside) return heard(name, server, new StdioClientTransport({ command: server.command, args: server.args ?? [], env: own, cwd, stderr: "pipe" }));
      const run = walledServer(server, places, { workspaceRoot: options.workspaceRoot, ...(options.jail ? { jail: options.jail } : {}) });
      refused.delete(name);
      held.set(name, run.bare === undefined ? undefined : `only the container holds it: ${run.bare}`);
      return heard(name, server, new (run.walled ? HeldServer : StdioClientTransport)({ command: run.file, args: run.args, env: own, cwd, stderr: "pipe" }, run.release, `it stopped, and the sandbox may be why: ${SERVER_SETTINGS}`));
    }
    return new StreamableHTTPClientTransport(new URL(url!), {
      requestInit: Object.keys(headers).length ? { headers } : {},
      fetch: patientFetch(name, holdsSecret ? unredirectedFetch : undefined),
    });
  };

  /** What a server's settings come to with their secrets in place, hashed; undefined while the vault is locked, as a server up then stays up. */
  function sentTo(name: string, server: McpServerConfig): string | undefined {
    if (!hasSecretRef(server)) return "";
    try {
      return createHash("sha256").update(JSON.stringify(mcpSettings(name, server, options.secrets))).digest("hex");
    } catch {
      return options.secrets.attached()?.status().state === "locked" ? undefined : "refused";
    }
  }

  const waits = options.waits ?? WAITS;
  const status: McpStatus = named();
  const slots = new Map<string, Slot>();
  /** What is still closing, by name: the next of that name waits for it. */
  const leaving = new Map<string, Promise<void>>();
  /** What its last start set aside, of each server. */
  const notes = new Map<string, string | undefined>();
  /** Where the data of each from before its command changed is. */
  const kept = new Map<string, string | undefined>();
  /** Why the sandbox does not hold one. */
  const held = new Map<string, string | undefined>();
  /** Those with a tool the system refused something, until a call works. */
  const refused = new Set<string>();
  /** What the config says of each, as it was last read. */
  const told = new Map<string, string | undefined>();
  const noteOf = (name: string): string => [notes.get(name), kept.get(name), held.get(name), refused.has(name) ? "the sandbox may be why a tool failed" : undefined, told.get(name)].filter(Boolean).join(". ");
  const standing = (): McpStatus => named(Object.fromEntries(Object.entries(status).map(([name, s]) => [name, { ...s, ...(noteOf(name) ? { note: noteOf(name) } : {}) }])));
  /** The config as it was last read. */
  let entries: McpConfig["servers"] = named();
  let context: ModuleContext | undefined;
  let offVault: (() => void) | undefined;
  let stopping = false;
  /** The vault changed, and the servers were not looked at since. */
  let vaultDue = false;

  /** Whether a secret a running server was given is another now, or no longer its. */
  function outdated(name: string, slot: Slot): boolean {
    const now = sentTo(name, slot.server);
    return now !== undefined && now !== slot.sent;
  }

  /** Its connection, made or made again; one is made at a time, whoever asks, and no turn's Stop ends it for the rest. */
  function comeUp(name: string, slot: Slot): Promise<Link> {
    slot.coming ??= turnStop.exit(() => connect(name, slot)).finally(() => (slot.coming = undefined));
    return slot.coming;
  }

  async function connect(name: string, slot: Slot): Promise<Link> {
    clearTimeout(slot.retry);
    slot.sent = sentTo(name, slot.server);
    await leaving.get(name);
    let made = false;
    let exit = (): number | undefined => undefined;
    try {
      if (slot.server.own && !slot.server.outside) await readyJail(options.jail);
      if (slot.end.signal.aborted) throw new Error(`${name} was changed or turned off`);
      const transport = transportFor(name, slot.server);
      made = true;
      exit = exitOf(transport);
      const link = await openLink(transport, slot.end.signal, () => relistSoon(name, slot));
      if (slot.end.signal.aborted) {
        await closeLink(link, true);
        throw new Error(`${name} was changed or turned off`);
      }
      const old = slot.link;
      Object.assign(slot, { link, since: Date.now(), failed: undefined });
      if (old) void closeLink(old, false);
      link.client.onclose = () => down(name, slot, link, new Stopped(exit()));
      if (link.client.transport === undefined) throw new Stopped(exit());
      offer(name, slot, link);
      return link;
    } catch (failed) {
      const err = slot.server.command && wasCut(failed) ? new Stopped(exit()) : failed;
      if (!made) prints.delete(name);
      slot.failed = { at: Date.now(), why: NotUp.from(err) };
      if (!slot.end.signal.aborted) down(name, slot, slot.link, err, err instanceof WallUnsure || (made && comesBack(err)));
      if (err instanceof PlaceMoved) options.gate?.again();
      // What the server said of it is cut for the call that asked too, which was not sent.
      throw err instanceof McpError || err instanceof StreamableHTTPError ? new Error(whyNot(err, hasSecretRef(slot.server))) : err;
    }
  }

  /** It is not connected: say why, and try it again later when that can help. Its tools stay, as a call tries it at once. */
  function down(name: string, slot: Slot, link: Link | undefined, err: unknown, again = true): void {
    if (slots.get(name) !== slot || slot.link !== link) return;
    slot.link = undefined;
    if (link) {
      void closeLink(link, false);
      if (Date.now() - slot.since > STEADY_MS) slot.tries = 0;
    }
    const error = options.secrets.scrub(whyNot(err, hasSecretRef(slot.server)));
    const was = status[name];
    const wait = again ? waitBefore(slot.tries++, err, waits) : undefined;
    status[name] = { connected: false, tools: [], ...(was?.offers ? { offers: was.offers } : {}), ...(was?.changed ? { changed: was.changed } : {}), ...(was?.fresh ? { fresh: was.fresh } : {}), ...(was?.full ? { full: true } : {}), error, ...(wait !== undefined ? { retryAt: Date.now() + wait } : {}) };
    // Once for each reason, not at each try.
    if (was?.error !== error) report(`${name}: not connected (${err instanceof NoSecret ? err.message : error})`);
    clearTimeout(slot.retry);
    if (wait !== undefined) slot.retry = setTimeout(() => void comeUp(name, slot).catch(() => undefined), wait).unref();
  }

  /** Its tools are looked at again a moment after it says they changed, one look at a time however often it says so. */
  function relistSoon(name: string, slot: Slot): void {
    if (slot.due || slot.end.signal.aborted) return;
    slot.due = true;
    const before = slot.look;
    slot.look = (async () => {
      await before;
      await sleep(RELIST_MS, undefined, { signal: slot.end.signal, ref: false }).catch(() => undefined);
      slot.due = false;
      if (!slot.end.signal.aborted) await relist(name, slot);
    })();
  }

  async function relist(name: string, slot: Slot): Promise<void> {
    const link = slot.link;
    if (!link) return;
    try {
      const tools = await listAgain(link);
      if (slot.link !== link) return;
      link.tools = tools;
      offer(name, slot, link);
    } catch (err) {
      if (slot.link !== link) return;
      if (lostSession(err, link)) await comeUp(name, slot).catch(() => undefined);
      else report(`${name}: its changed tools could not be read (${whyNot(err, false)})`);
    }
  }

  function takeBack(slot: Slot): void {
    for (const tool of slot.registered.splice(0)) context!.unregisterTool?.(tool);
    slot.offered = undefined;
  }

  /** Register the tools it has now, each with its floor; those already there as they are, are left. */
  function offer(name: string, slot: Slot, link: Link): void {
    const { server } = slot;
    const offers = link.tools.map((t) => ({ name: t.name, is: toolHash(t), ...(t.description ? { description: t.description } : {}) }));
    if (server.hidden) {
      status[name] = { connected: true, tools: offers.map((t) => t.name), offers };
      return;
    }
    // Where a tool is off, one that is new may be it by another name: it asks.
    const asks = server.module ? undefined : options.gate?.askingTools(name, link.tools, server);
    const changed = asks?.changed ?? [];
    const fresh = (asks?.fresh ?? []).filter((tool) => safeAside(server, tool));
    const asking = [...changed, ...fresh];
    options.turnedOff?.(link.tools.filter((t) => floorFor(server, t.name) === "off").map((t) => mcpToolName(name, t.name)));
    const offered = JSON.stringify([link.tools.map((t) => [t.name, toolHash(t), t.annotations?.readOnlyHint === true]), asking]);
    if (offered !== slot.offered) {
      takeBack(slot);
      for (const tool of link.tools) if (floorFor(server, tool.name) !== "off") register(name, slot, tool, asking.includes(tool.name));
      slot.offered = offered;
    }
    status[name] = { connected: true, tools: [...slot.registered], offers, ...(changed.length ? { changed } : {}), ...(fresh.length ? { fresh } : {}), ...(asks?.full ? { full: true } : {}) };
  }

  function register(name: string, slot: Slot, tool: Tool, asks: boolean): void {
    const { server } = slot;
    const def: ToolDef = {
      name: mcpToolName(name, tool.name),
      description: tool.description ?? `${tool.name} from ${name}`,
      inputSchema: (tool.inputSchema as Record<string, unknown>) ?? { type: "object" },
    };
    const as = toolHash(tool);
    try {
      context!.registerTool(
        def,
        async (input) => {
          const result = await call(name, slot, { name: tool.name, arguments: input }, as).catch((err: unknown) => {
            throw new Error(failure(name, server, err));
          });
          const text = readable(name, server, renderContent(result.content) || (result.isError ? `${tool.name} reported an error` : ""));
          if (result.isError) throw new Error(withoutQueries(text) + heldBack(name, slot, text));
          refused.delete(name);
          const images = imagesIn(result.content);
          return images.length ? { text, images } : text;
        },
        server.risks?.(tool.name) ?? { floor: !asks && floorFor(server, tool.name) === "safe" ? "safe" : "risky", beyondAuto: () => beyondAutoByName(tool.name) },
        // KOS's own servers change with KOS; the owner's yes to any other is to the tool as it was.
        { ...(server.projects?.length ? { tags: server.projects.map((p) => `project:${p}`) } : {}), ...(server.module ? {} : { is: as }), ...(tool.annotations?.readOnlyHint === true ? { readOnly: true } : {}) },
      );
      slot.registered.push(def.name);
    } catch (err) {
      // A name already taken is this tool's problem, not the server's.
      report(`${def.name}: not registered (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  /** What to add to an error of a tool that says the system refused it: the sandbox may have, and its row says so too. Never what, nor what would open it, as those are the server's own words. */
  function heldBack(name: string, { server }: Slot, text: string): string {
    if (!server.own || server.outside) return "";
    const heard = new Refusals(options.workspaceRoot);
    heard.hear(text);
    if (!heard.any()) return "";
    refused.add(name);
    return `\n(${name} runs in the sandbox, which may be why: ${SERVER_SETTINGS}.)`;
  }

  /**
   * One tool called. A server that lost its session, and says so to a ping
   * too, refused the call and did not do it, so it is connected again and the
   * call is sent once more; no other failure is, as the server may have done
   * it. `as`: the tool the call was let through for, checked before each send.
   */
  async function call(name: string, slot: Slot, asked: { name: string; arguments: Record<string, unknown> }, as?: string): ReturnType<typeof callOn> {
    const send = async (link: Link): ReturnType<typeof callOn> => {
      if (as !== undefined) sameTool(link, asked.name, as);
      return callOn(link, asked);
    };
    // Its tools changed and are not looked at yet: what is sent goes by what they are now.
    if (slot.look) await orStopped(slot.look);
    const link = slot.link ?? (await orStopped(comeUp(name, slot)));
    try {
      return await send(link);
    } catch (err) {
      if (!lostSession(err, link) || !(await orStopped(sessionGone(link)))) {
        if (isGone(err, link)) down(name, slot, link, err);
        throw err;
      }
    }
    return send(slot.link && slot.link !== link ? slot.link : await orStopped(comeUp(name, slot)));
  }

  /** Close a server and take its tools back. Done once it is closed. */
  function drop(name: string, slot: Slot, now = false): Promise<void> {
    slots.delete(name);
    prints.delete(name);
    slot.end.abort();
    clearTimeout(slot.retry);
    takeBack(slot);
    delete status[name];
    const { link, coming } = slot;
    slot.link = undefined;
    const gone = (async () => {
      await coming?.catch(() => undefined);
      if (link) await closeLink(link, now);
      slot.server.release?.();
    })().finally(() => {
      if (leaving.get(name) === gone) leaving.delete(name);
    });
    leaving.set(name, gone);
    return gone;
  }

  /**
   * Make the live set match the config: servers no longer wanted are
   * dropped, servers newly wanted are brought up, and a server whose entry
   * changed (command, args, env, floors) is brought up again with the new
   * one, as is one whose secret is another now or was taken from it. What is
   * up, wanted and unchanged is left alone, so a toggle elsewhere does not
   * restart it. On a change in the vault, a server that is not
   * up and needs a secret is tried again too. The set is changed at once, so
   * two asked together never bring a server up twice; the servers then come
   * and go side by side, and this ends when those it touched have. None is
   * brought up once the module is stopping.
   */
  async function match(again: readonly string[] = []): Promise<McpStatus> {
    if (stopping) return standing();
    if (!context) throw new Error("mcp module is not active");
    const config = (options.config ?? (() => readMcpConfig(options.workspaceRoot)))();
    entries = config.servers;
    options.turnedOff?.(Object.entries(entries).flatMap(([name, server]) => offIn(server).filter((tool) => !tool.includes("*")).map((tool) => mcpToolName(name, tool))));
    const wanted = new Map(Object.entries(config.servers).filter(([, s]) => s.enabled !== false));
    const vaultMoved = vaultDue;
    vaultDue = false;
    const moves: Promise<unknown>[] = [];
    for (const [name, slot] of slots) {
      const server = wanted.get(name);
      const stands = server && !again.includes(name) && slot.spec === specOf(server) && !(slot.link || slot.coming ? outdated(name, slot) : vaultMoved && hasSecretRef(server));
      if (!stands) moves.push(drop(name, slot));
    }
    for (const [name, server] of Object.entries(config.servers)) {
      told.set(name, server.note);
      // A config computed but not brought up holds nothing: its jail is undone now.
      if (!wanted.has(name) || slots.has(name)) {
        server.release?.();
        continue;
      }
      const slot: Slot = { server, spec: specOf(server), since: 0, end: new AbortController(), tries: 0, due: false, registered: [] };
      slots.set(name, slot);
      status[name] = { connected: false, tools: [] };
      moves.push(comeUp(name, slot).catch(() => undefined));
    }
    // One an earlier look let go may still be closing, with its folders in use.
    await Promise.all([...moves, ...leaving.values()]);
    return standing();
  }

  const matchOrSay = (why: string): Promise<unknown> => match().catch((err: unknown) => report(`${why}: ${err instanceof Error ? err.message : String(err)}`));

  /** One unlock can tell of several changes at once, and a reload asked just after has them all: they are one. */
  function onVault(): void {
    if (vaultDue) return;
    vaultDue = true;
    setImmediate(() => vaultDue && void matchOrSay("reload on vault change"));
  }

  const locked = (): boolean => options.secrets.attached()?.status().state === "locked";

  async function ready(): Promise<void> {
    const until = Date.now() + (options.readyMs ?? READY_MS);
    // Looked at again and again, as an unlock starts them over, and an account's server is not known of before it.
    while (Date.now() < until && (vaultDue || locked() || [...slots.values()].some((slot) => slot.coming))) await sleep(READY_LOOK_MS, undefined, { ref: false });
  }

  async function up(name: string): Promise<void> {
    const over = new AbortController();
    const late = sleep(options.readyMs ?? READY_MS, undefined, { ref: false, signal: over.signal }).then(() => {
      throw new NotUp("it did not start in time; it may be up on another try");
    });
    late.catch(() => undefined);
    const waited = <T>(work: Promise<T>): Promise<T> => orStopped(Promise.race([work, late]));
    try {
      while (!stopping) {
        // An unlock has just told of it, and its entry is not read yet.
        if (vaultDue) {
          await waited(sleep(READY_LOOK_MS, undefined, { ref: false }));
          continue;
        }
        const slot = slots.get(name);
        if (!slot) throw new NotUp("it is not set up to run");
        if (slot.link) return;
        const { failed } = slot;
        if (!slot.coming && failed && Date.now() - failed.at < JUST_FAILED_MS && (status[name]?.retryAt ?? 0) > Date.now()) throw failed.why;
        try {
          await waited(comeUp(name, slot));
          return;
        } catch (err) {
          // Its entry changed as it started: the new one is what is waited for.
          if (!slots.has(name)) throw new NotUp("it was turned off");
          if (slots.get(name) === slot) throw slot.coming ? err : (slot.failed?.why ?? err);
        }
      }
      throw new NotUp("KOS is stopping");
    } finally {
      over.abort();
    }
  }

  return {
    manifest: {
      name: "mcp",
      version: "1.0.0",
      provides: [],
      riskTier: "risky",
    },
    activate(ctx: ModuleContext) {
      context = ctx;
      stopping = false;
      /*
       * A vault opening lets a server needing its secrets come up, Google's
       * among them; one locking takes Google down, as its config needs the
       * vault. A secret changed or deleted there restarts or stops the
       * server that has it; one already up as the vault locks stays up.
       */
      offVault?.();
      offVault = options.secrets.onVaultChange(onVault);
      // KOS's start does not wait on them.
      void matchOrSay("servers not read");
    },
    async deactivate() {
      // Set first: a reload asked now (a vault change, Google's own) finds it and brings nothing up.
      stopping = true;
      offVault?.();
      offVault = undefined;
      for (const [name, slot] of slots) void drop(name, slot, true);
      await Promise.all(leaving.values());
    },
    ...(options.gate ? { gate: options.gate } : {}),
    reload: match,
    status: standing,
    printed: (name) => (status[name]?.connected === false ? prints.get(name)?.() : undefined),
    reach: () =>
      [...slots]
        .filter(([, slot]) => !slot.server.hidden)
        .map(([name, slot]) => ({
          name,
          state: slot.link ? "up" : locked() && hasSecretRef(slot.server) ? "locked" : status[name]?.error ? "down" : "starting",
          tools: slot.registered.map((tool) => tool.slice(mcpToolName(name, "").length)),
          ...(slot.server.projects?.length ? { projects: slot.server.projects } : {}),
          ...(slot.server.untrusted ? { outside: true } : {}),
        })),
    ready,
    up,
    absent: () =>
      [...slots]
        .filter(([, slot]) => !slot.link && slot.offered === undefined && !slot.server.module && !slot.server.hidden)
        .map(([name, slot]) => ({ name, locked: locked() && hasSecretRef(slot.server) })),
    off: (tool) =>
      Object.entries(entries).some(([name, server]) => {
        const at = mcpToolName(name, "");
        if (!tool.startsWith(at)) return false;
        // By the server's own names for it, as it lists them or as the entry has them; else, for a glob, by the name asked for.
        const names = [...(status[name]?.offers ?? []).map((t) => t.name), ...Object.keys(server.tools ?? {}).filter((own) => !own.includes("*"))].filter((own) => mcpToolName(name, own) === tool);
        return (names.length ? names : [tool.slice(at.length)]).some((own) => floorFor(server, own) === "off");
      }),
    call: async (server, tool, args) => {
      const slot = slots.get(server);
      if (!slot) throw new Error(`${server} is not connected`);
      if (floorFor(slot.server, tool) === "off") throw new Error(TOOL_OFF);
      const result = await queryless(() => call(server, slot, { name: tool, arguments: args }));
      // Rewritten as a registered tool's result is, an error's text too: a sign-in prompt never leaves as the server wrote it.
      const raw = renderContent(result.content);
      const text = raw && slot.server.results ? slot.server.results(raw) : raw;
      if (result.isError) throw new Error(withoutQueries(text || `${tool} reported an error`));
      return text;
    },
  };
}
