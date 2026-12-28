import { withoutUnseen } from "@kos/shared";

import { MCP_PICKS, mcpConfigFor, mcpNameFor, pickConfig, type McpListing } from "../catalog/catalog.js";
import { addressOf, RecordError } from "../secrets/records.js";
import { VaultError } from "../secrets/vault.js";
import { allAsking, floorFor, hasOff, keepingOff, offUnlisted, readMcpConfig, removeMcpServer, safeAhead, serversFromJson, setMcpServerEnabled, upsertMcpServers, withFloors, type McpOffer, type McpServerConfig, type ToolFloor } from "../tools/mcp.js";
import { clearServer } from "../tools/mcpgate.js";
import type { Said } from "../tools/mcpmarks.js";
import { BadToken, keepTokens, ownSecrets, tokenOf, VaultShut, withToken } from "../tools/mcptoken.js";
import type { Kernel } from "./kernel.js";
import type { ApiResponse } from "./server.js";

/**
 * Servers in mcp.json, as routes (docs/modules.md). The file is the owner's;
 * these edit it the way the owner would, then bring the live set in line, so
 * a server added here is answering before the reply is. A token goes to the
 * vault, never to the file, the audit log or an answer.
 */

type Servers = Record<string, McpServerConfig>;

/** The most of a tool's own description the sheet can open. */
const ABOUT_MOST = 4000;

const ok = (body: unknown): ApiResponse => ({ status: 200, body });
const fail = (status: number, error: string): ApiResponse => ({ status, body: { error } });
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const mapOf = <T>(value: unknown): Record<string, T> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, T>) : {});

/** A refusal in its own words. A vault not open is told apart (`vault`), so the form can offer to open it. */
function refused(err: unknown): ApiResponse {
  if (err instanceof VaultShut) return { status: 409, body: { error: err.message, vault: err.state } };
  if (err instanceof BadToken || err instanceof RecordError) return fail(400, err.message);
  if (err instanceof VaultError) return fail(409, err.message);
  throw err;
}

/** Entries the owner gave, their tokens put in the vault, written and brought up. `typed` is the header they said holds one; `again` starts them over even as they were; `said` is what the owner said of its tools. */
async function save(kernel: Kernel, given: Servers, typed?: string, again = false, said?: Said): Promise<{ names: string[]; status: Awaited<ReturnType<Kernel["mcp"]["reload"]>> }> {
  const { root } = kernel.workspace;
  const { servers, handles, undo } = keepTokens(kernel.secrets.attached(), given, readMcpConfig(root).servers, typed);
  try {
    if (kernel.mcp.gate) kernel.mcp.gate.approve(servers, said);
    else upsertMcpServers(root, servers);
  } catch (err) {
    undo();
    throw err;
  }
  const names = Object.keys(servers);
  for (const handle of handles) kernel.audit.record({ tool: "secrets.write", args: { handle, servers: names }, result: "a server's token kept", isError: false, userId: kernel.profile.ownerId });
  return { names, status: await kernel.mcp.reload(again ? names : []) };
}

async function added(kernel: Kernel, given: Servers, typed?: string): Promise<ApiResponse> {
  try {
    const { names, status } = await save(kernel, keepingOff(given, readMcpConfig(kernel.workspace.root).servers), typed);
    return ok({ added: names, status: Object.fromEntries(names.map((n) => [n, status[n] ?? { connected: false, tools: [] }])) });
  } catch (err) {
    return refused(err);
  }
}

/** What a server says one of its tools does, as one plain line. */
function about(description: string, kernel: Kernel): string {
  const line = kernel.secrets.scrub(withoutUnseen(description.replace(/\s+/g, " ")).trim());
  return line.length > ABOUT_MOST ? `${line.slice(0, ABOUT_MOST - 1).trimEnd()}…` : line;
}

function list(kernel: Kernel): unknown[] {
  const status = kernel.mcp.status();
  const vault = kernel.secrets.attached();
  return Object.entries(readMcpConfig(kernel.workspace.root).servers).map(([name, s]) => {
    const token = tokenOf(s);
    const at = s.url ? addressOf(s.url) : undefined;
    const { offers, changed, fresh, ...up } = status[name] ?? {};
    const printed = kernel.mcp.printed(name);
    return {
      name,
      transport: s.command ? "stdio" : "http",
      command: s.command ? [s.command, ...(s.args ?? [])].join(" ") : (s.url ?? ""),
      ...(at ? { at } : {}),
      enabled: s.enabled !== false,
      risk: s.risk ?? "risky",
      safeAhead: safeAhead(s),
      floors: s.tools ?? {},
      untrusted: s.untrusted === true,
      ...(s.outside ? { outside: true } : {}),
      projects: s.projects ?? [],
      // `own`: a secret this server alone has, so removing the server may remove it.
      ...(token ? { token: { ...token, own: vault ? ownSecrets(vault, name, s).length > 0 : false } } : {}),
      ...(kernel.mcp.gate ? { approval: kernel.mcp.gate.standing(name, s) } : {}),
      ...up,
      ...(printed ? { printed } : {}),
      ...(offers
        ? {
            offers: [
              ...offers.map(({ name: tool, is, description }) => ({ name: tool, is, ...(description ? { about: about(description, kernel) } : {}), ...(changed?.includes(tool) ? { floor: "risky", changed: true } : fresh?.includes(tool) ? { floor: "risky", fresh: true } : { floor: floorFor(s, tool) }) })),
              ...offUnlisted(s, offers.map((t) => t.name)).map((tool) => ({ name: tool, floor: "off", unlisted: true })),
            ],
          }
        : {}),
    };
  });
}

/** What the owner changed on one server: its token, whether it runs outside the sandbox, whether what it says is outside text, and which of its tools are off or run unasked. */
async function change(kernel: Kernel, body: Record<string, unknown>): Promise<ApiResponse> {
  const name = text(body.name);
  const server = readMcpConfig(kernel.workspace.root).servers[name];
  if (!server) return fail(404, `no server named ${name} in mcp.json`);
  // A save here is the owner's yes to the whole entry, so it is taken only for one they already said yes to.
  if (kernel.mcp.gate && kernel.mcp.gate.standing(name, server).state !== "approved") return fail(409, `${name} changed outside KOS. Answer its ask in the Inbox first.`);
  const { untrusted: was, outside: wasOut, ...rest } = server;
  const outside = server.command !== undefined && (typeof body.outside === "boolean" ? body.outside : wasOut === true);
  const untrusted = typeof body.untrusted === "boolean" ? body.untrusted : was === true;
  // The tools as the owner saw them, by the hash each was listed with: one that is another by now asks.
  const saw = mapOf<unknown>(body.saw);
  const { offers = [], changed = [], fresh = [] } = kernel.mcp.status()[name] ?? {};
  const isOf = (tool: string): string | undefined => (Object.hasOwn(saw, tool) && typeof saw[tool] === "string" ? saw[tool] : offers.find((t) => t.name === tool)?.is);
  const isSeen = (t: McpOffer): boolean => Object.hasOwn(saw, t.name) && saw[t.name] === t.is;
  // Started over, what is listed now is known; those that ask as new or changed go on asking, by the entry.
  const over = body.over === true && offers.length > 0;
  const stillAsk = over ? offers.filter((t) => isSeen(t) && [...changed, ...fresh].includes(t.name)).map((t) => [t.name, "risky"] as const) : [];
  // Safe is a yes to a tool as it is: one nobody has seen has no hash, and asks.
  const chosen = Object.fromEntries(
    Object.entries(mapOf<unknown>(body.tools))
      .filter((e): e is [string, ToolFloor] => e[1] === "off" || e[1] === "safe" || e[1] === "risky")
      // A name that holds a "*" is written for its Off alone: any other word would be of all it matches.
      .filter(([tool, floor]) => !tool.includes("*") || floor === "off" || floorFor(server, tool) === "off")
      .map(([tool, floor]) => [tool, floor === "safe" && (isOf(tool) === undefined || tool.includes("*")) ? "risky" : floor]),
  );
  const floors: Record<string, ToolFloor> = { ...Object.fromEntries(stillAsk), ...chosen };
  // All ask is of the tools it adds later too, so whatever let one of those run goes with it.
  const next = withFloors({ ...(body.allAsk === true ? allAsking(rest) : rest), ...(untrusted ? { untrusted } : {}), ...(outside ? { outside } : {}) }, floors);
  const kept = tokenOf(server);
  const header = text(body.header) || kept?.header || "Authorization";
  // The token it has, moved to another header by its reference, when only the header is new.
  const token = text(body.token) || (kept && kept.header.toLowerCase() !== header.toLowerCase() ? `{{secret:${kept.secret}}}` : "");
  try {
    const set = Object.keys(floors);
    // As the first is turned off, one that is not as they saw it may be that one by another name: it is new.
    const unseen = over || (!hasOff(server) && hasOff(next)) ? offers.filter((t) => !isSeen(t)).map((t) => t.name) : [];
    const said: Said = { set: Object.fromEntries(set.map((tool) => [tool, isOf(tool)])), safe: set.filter((tool) => floors[tool] === "safe"), unseen, ...(over ? { over: { listed: Object.fromEntries(offers.map((t) => [t.name, t.is])), safe: Object.fromEntries(offers.filter((t) => isSeen(t) && floorFor(next, t.name) === "safe").map((t) => [t.name, t.is])) } } : {}) };
    const { status } = await save(kernel, { [name]: token ? withToken(next, token, header) : next }, header, true, said);
    return ok({ name, ...(status[name] ?? {}) });
  } catch (err) {
    return refused(err);
  }
}

async function remove(kernel: Kernel, name: string, withSecret: boolean): Promise<ApiResponse> {
  const { root } = kernel.workspace;
  const vault = kernel.secrets.attached();
  const own = withSecret && vault ? ownSecrets(vault, name, readMcpConfig(root).servers[name]) : [];
  if (!removeMcpServer(root, name)) return fail(404, `no server named ${name} in mcp.json`);
  kernel.mcp.gate?.forget(name);
  await kernel.mcp.reload();
  clearServer(root, name);
  for (const { handle } of own) {
    vault!.remove(handle);
    kernel.audit.record({ tool: "secrets.delete", args: { handle, server: name }, result: "deleted with its server, data key rotated", isError: false, userId: kernel.profile.ownerId });
  }
  return ok({ removed: name });
}

export async function mcpRoute(kernel: Kernel, method: string, path: string, body: Record<string, unknown>): Promise<ApiResponse | undefined> {
  if (method === "GET" && path === "/api/mcp") return ok({ servers: list(kernel) });
  if (method !== "POST" || !path.startsWith("/api/mcp/")) return undefined;
  const name = text(body.name);
  const off = body.enabled === false ? { enabled: false } : {};

  switch (path) {
    /** One or more servers: a config in either shape, or one server's entry under `name`, with its token beside it. */
    case "/api/mcp/add": {
      let raw: unknown = body.server;
      if (typeof body.json === "string") {
        try {
          raw = JSON.parse(body.json);
        } catch {
          return fail(400, "that is not JSON");
        }
      }
      const servers = serversFromJson(raw, name || undefined);
      const token = text(body.token);
      if (Object.keys(servers).length === 0) return fail(400, "no server in that: it needs a name and a command or a url");
      if (!token) return added(kernel, servers);
      const server = servers[name];
      if (!server) return fail(400, "a token goes with one server and its name");
      const header = text(body.header) || "Authorization";
      try {
        return await added(kernel, { [name]: withToken(server, token, header) }, header);
      } catch (err) {
        return refused(err);
      }
    }

    /** One of the reference servers, added as its project documents it; off on request. */
    case "/api/mcp/pick": {
      const pick = MCP_PICKS.find((p) => p.name === name);
      if (!pick) return fail(404, `no pick named ${name}`);
      return added(kernel, { [pick.name]: { ...pickConfig(pick, { workspace: kernel.workspace.root }), ...off } });
    }

    /** A registry listing, written with the owner's answers for what it asks. */
    case "/api/mcp/catalog": {
      const listing = mapOf<unknown>(body.listing) as unknown as McpListing;
      if (typeof listing.name !== "string") return fail(400, "listing required");
      let server: McpServerConfig;
      try {
        server = mcpConfigFor(listing, mapOf<number>(body.choice), mapOf<string>(body.values));
      } catch (err) {
        return fail(400, err instanceof Error ? err.message : String(err));
      }
      return added(kernel, { [name || mcpNameFor(listing.name)]: { ...server, ...(body.risk === "safe" ? { risk: "safe" as const } : {}), ...off } });
    }

    case "/api/mcp/change":
      return change(kernel, body);

    /** `secret`: its token goes from the vault too, when no other server or place has it. */
    case "/api/mcp/remove":
      return name ? remove(kernel, name, body.secret === true) : fail(400, "name required");

    case "/api/mcp/enable": {
      const enabled = body.enabled === true;
      if (!name) return fail(400, "name required");
      if (!setMcpServerEnabled(kernel.workspace.root, name, enabled)) return fail(404, `no server named ${name} in mcp.json`);
      if (enabled) kernel.mcp.gate?.turnOn(name);
      const status = await kernel.mcp.reload();
      return ok({ name, enabled, ...(status[name] ?? {}) });
    }

    case "/api/mcp/reload":
      return ok({ status: await kernel.mcp.reload() });
  }
  return undefined;
}
