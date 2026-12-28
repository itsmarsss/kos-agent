import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { McpError, ToolListChangedNotificationSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import type { ChildProcess } from "node:child_process";

import { turnStop } from "../kernel/caller.js";
import { callTool, inCall, NoSecret, TooManyRequests, unanswered, wasCut } from "./mcphttp.js";
import { toolHash } from "./mcphash.js";

/** One connection to one MCP server, and what a failure on it means: whether to connect again, and whether the call was done. */

/** How long a server has to connect and list its tools. */
const COME_UP_MS = 60_000;
/** How long a server has to answer whether it still has a session. */
const PING_MS = 10_000;
/** The most pages of tools read from one server. */
const PAGES_MOST = 50;

export interface Link {
  client: Client;
  transport: Transport;
  /** What it lists now. */
  tools: Tool[];
  /** The calls sent on it and not answered yet. */
  underWay: Set<Promise<unknown>>;
  /** Whether its session is gone, once asked. */
  gone?: Promise<boolean> | undefined;
}

/** Its tools, one of each name: the first of two is the tool, for all that goes by the name. */
async function toolsOf(client: Client, signal: AbortSignal): Promise<Tool[]> {
  const tools = new Map<string, Tool>();
  let cursor: string | undefined;
  for (let page = 0; page < PAGES_MOST; page++) {
    const listed = await inCall((options) => client.listTools(cursor === undefined ? undefined : { cursor }, { ...options, signal }), COME_UP_MS);
    for (const tool of listed.tools) if (!tools.has(tool.name)) tools.set(tool.name, tool);
    cursor = listed.nextCursor;
    if (!cursor) break;
  }
  return [...tools.values()];
}

/** Connect and list its tools, inside its own time; nothing is left open when either fails. */
export async function openLink(transport: Transport, ends: AbortSignal, onChanged: () => void): Promise<Link> {
  const signal = AbortSignal.any([ends, AbortSignal.timeout(COME_UP_MS)]);
  const client = new Client({ name: "kos", version: "1.0.0" });
  client.setNotificationHandler(ToolListChangedNotificationSchema, onChanged);
  try {
    await inCall((options) => client.connect(transport, { ...options, signal }), COME_UP_MS);
    return { client, transport, tools: await toolsOf(client, signal), underWay: new Set() };
  } catch (err) {
    await shut(client);
    throw err;
  }
}

/** Its tools as it lists them now. */
export const listAgain = (link: Link): Promise<Tool[]> => toolsOf(link.client, AbortSignal.timeout(COME_UP_MS));

export async function callOn(link: Link, call: { name: string; arguments: Record<string, unknown> }): ReturnType<Client["callTool"]> {
  const sent = callTool(link.client, call);
  link.underWay.add(sent);
  try {
    return await sent;
  } finally {
    link.underWay.delete(sent);
  }
}

async function shut(client: Client): Promise<void> {
  try {
    await client.close();
  } catch {
    // Already gone. The point was that it is not running any more.
  }
}

/** Close it. Over HTTP the calls under way end first, each in its own time, and nothing waits on them; a program is ended at once, as two of one are not run together. */
export async function closeLink(link: Link, now: boolean): Promise<void> {
  link.client.onclose = undefined;
  if (now || link.underWay.size === 0 || !(link.transport instanceof StreamableHTTPClientTransport)) return shut(link.client);
  void Promise.allSettled([...link.underWay]).then(() => shut(link.client));
}

/** A 400's words that may be for a session the server does not have. Wide, as a ping settles it: "SMTP session closed" is one too. */
const NO_SESSION = /session|not initialized/i;

/** Whether a refusal reads as one for a session the server no longer has. What it called for the request can have said it too: `sessionGone` settles it. */
export function lostSession(err: unknown, link: Link): boolean {
  if (!(err instanceof StreamableHTTPError) || !(link.transport instanceof StreamableHTTPClientTransport) || link.transport.sessionId === undefined) return false;
  // 404 is the protocol's word for it; some servers say 400.
  return err.code === 404 || (err.code === 400 && NO_SESSION.test(err.message));
}

/** Whether the session is gone for sure: a ping on it is refused for it too. Only then was a call refused for it not done. Asked once for all who wait. */
export function sessionGone(link: Link): Promise<boolean> {
  link.gone ??= turnStop
    .exit(() => inCall((options) => link.client.ping(options), PING_MS))
    .then(() => false, (err: unknown) => lostSession(err, link))
    .then((gone) => {
      if (!gone) link.gone = undefined;
      return gone;
    });
  return link.gone;
}

/** Reads the code a server's program ended with, once it has; none for one at an address, or one a signal ended. Asked for before it starts. */
export function exitOf(transport: Transport): () => number | undefined {
  if (!(transport instanceof StdioClientTransport)) return () => undefined;
  let child: ChildProcess | undefined;
  const start = transport.start.bind(transport);
  transport.start = async () => {
    await start();
    child = transport["_process"];
  };
  return () => child?.exitCode ?? undefined;
}

/** Whether the server is gone, rather than failing one call. */
export function isGone(err: unknown, link: Link): boolean {
  if (link.client.transport === undefined) return true;
  return err instanceof TypeError || (err instanceof StreamableHTTPError && err.code !== undefined && err.code >= 502 && err.code <= 504);
}

/** Whether trying again by itself could help: not where only the owner can (its token, its address, a program to install). */
export function comesBack(err: unknown): boolean {
  if (err instanceof NoSecret || (err as { code?: unknown } | null)?.code === "ENOENT") return false;
  if (err instanceof StreamableHTTPError) return err.code !== 401 && err.code !== 403;
  return (err as { cause?: { message?: unknown } } | null)?.cause?.message !== "unexpected redirect";
}

/** Turned away at the door: what was asked was not begun. */
const NOT_BEGUN = new Set([401, 403, 429]);

/** Why a failed call may be done all the same, for the model; undefined when it was not. */
export function mayBeDone(err: unknown): string | undefined {
  if ((err instanceof McpError && wasCut(err)) || unanswered(err)) return "No answer came, so it may be done. Look before calling it again.";
  const unclear = err instanceof StreamableHTTPError ? !NOT_BEGUN.has(err.code ?? -1) : err instanceof SyntaxError;
  return unclear ? "It may be done all the same. Look before calling it again." : undefined;
}

export interface Waits {
  first: number;
  most: number;
}

/** The longest a server's own word on when to come back is kept to. */
const NAMED_MOST_MS = 24 * 3_600_000;

/** The waits between tries of a server that is not there: twice as long each time, up to the most, and never before the time it names. */
export const WAITS: Waits = { first: 5_000, most: 300_000 };

export function waitBefore(tries: number, err: unknown, waits: Waits): number {
  const named = err instanceof TooManyRequests ? (err.waitMs ?? 0) : 0;
  return Math.max(Math.min(named, NAMED_MOST_MS), Math.min(waits.most, waits.first * 2 ** Math.min(tries, 20)));
}

/** The tool a call was let through for is still the one the server has; a throw when it is not, before anything is sent. */
export function sameTool(link: Link, name: string, hash: string): void {
  const now = link.tools.find((t) => t.name === name);
  if (now && toolHash(now) === hash) return;
  throw new ToolChanged(now ? `${name} is not the tool it was when this call was let through. Nothing was sent; call it again.` : `The server has no ${name} any more. Nothing was sent.`);
}

export class ToolChanged extends Error {}
