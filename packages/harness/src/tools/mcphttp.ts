import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as sleep } from "node:timers/promises";

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { DEFAULT_REQUEST_TIMEOUT_MSEC } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";

import { turnStop } from "../kernel/caller.js";
import { withoutUnseen } from "@kos/shared";
import { withoutQueries } from "../secrets/scrub.js";

/**
 * One rule for every MCP server over HTTP: a request it turns away as one
 * too many (429) is sent once more after the time it names, when that is
 * short and inside the call's own time; and why a server is not connected,
 * in a few words.
 */

/** The longest KOS waits on a server's Retry-After before it says so instead. */
export const RETRY_WAIT_MS = 30_000;

/** The call under way, for the requests made for it: when its time is up, and what ends it early (Stop). */
const underway = new AsyncLocalStorage<{ until: number; signal: AbortSignal }>();

/** Work with a server, its requests held to `ms` and to the turn's Stop, a wait on a 429 among them. */
export function inCall<T>(work: (options: { timeout: number; signal?: AbortSignal }) => Promise<T>, ms: number = DEFAULT_REQUEST_TIMEOUT_MSEC): Promise<T> {
  const stop = turnStop.getStore();
  const signal = AbortSignal.any([AbortSignal.timeout(ms), ...(stop ? [stop] : [])]);
  return underway.run({ until: Date.now() + ms, signal }, () => work({ timeout: ms, ...(stop ? { signal: stop } : {}) }));
}

type ToolCall = { name: string; arguments: Record<string, unknown> };

/** One tool called, in the time a call has. */
export const callTool = (client: Client, call: ToolCall): ReturnType<Client["callTool"]> => inCall((options) => client.callTool(call, undefined, options));

/** The wait in words a person reads: seconds, minutes past two, and no count past a day. */
const inWords = (ms: number): string => (ms > 86_400_000 ? "more than a day" : ms < 120_000 ? `${Math.max(1, Math.ceil(ms / 1000))} s` : `${Math.ceil(ms / 60_000)} min`);

/** A server that turned a request away as one too many: how long to wait, when it says. */
export class TooManyRequests extends Error {
  constructor(server: string, readonly waitMs: number | undefined) {
    super(`${server} takes no more requests now (HTTP 429)${waitMs === undefined ? "; it does not say for how long" : `. Try again in ${inWords(waitMs)}`}.`);
    this.name = "TooManyRequests";
  }
}

/** Retry-After as milliseconds from now: whole seconds, or an HTTP date; undefined for anything else. */
export function retryAfterMs(header: string | null, now = Date.now()): number | undefined {
  const text = header?.trim() ?? "";
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  // A date has its day and month in words; a number of any other shape is no time.
  const at = /[a-z]{3}/i.test(text) ? Date.parse(text) : Number.NaN;
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

/** `send`, with a 429 waited out once where the server names a wait KOS can keep; otherwise it throws, saying how long. */
export function patientFetch(server: string, send: FetchLike = fetch): FetchLike {
  return async (url, init) => {
    const first = await send(url, init);
    if (first.status !== 429) return first;
    const wait = retryAfterMs(first.headers.get("retry-after"));
    await first.body?.cancel();
    const call = underway.getStore();
    if (wait === undefined || wait > RETRY_WAIT_MS || (call && Date.now() + wait >= call.until)) throw new TooManyRequests(server, wait);
    const ends = [init?.signal, call?.signal].filter((s): s is AbortSignal => !!s);
    await sleep(wait, undefined, { signal: AbortSignal.any(ends) });
    const again = await send(url, init);
    if (again.status !== 429) return again;
    await again.body?.cancel();
    throw new TooManyRequests(server, retryAfterMs(again.headers.get("retry-after")));
  };
}

/** Why a server's settings cannot be made: a few words for Settings (`short`), and what to do for the log. */
export class NoSecret extends Error {
  constructor(readonly short: string, message: string) {
    super(message);
    this.name = "NoSecret";
  }
}

const UNREACHABLE = new Set(["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"]);

/** What a failed fetch was, by the code under it, which can sit one deeper when several addresses were tried. */
function codeOf(err: unknown): string | undefined {
  const cause = (err as { cause?: { code?: unknown; errors?: { code?: unknown }[] } }).cause;
  const code = cause?.code ?? cause?.errors?.[0]?.code;
  return typeof code === "string" ? code : undefined;
}

/** What a failed fetch is when nothing had been sent yet. */
const NOT_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

/** Whether a request went out, or may have, and no answer came: what it asked for may be done. */
export function unanswered(err: unknown): boolean {
  if (err instanceof McpError) return err.code === ErrorCode.RequestTimeout;
  return err instanceof TypeError && !NOT_SENT.has(codeOf(err) ?? "");
}

/** The connection closed with a request under way, by the SDK's word or by its refusal to send on a closed one; a server's own error may carry the same number. */
export function wasCut(err: unknown): boolean {
  if (err instanceof McpError) return err.code === ErrorCode.ConnectionClosed && err.message.endsWith("Connection closed");
  return err instanceof Error && err.message === "Not connected";
}

/** A server's program ended by itself, with its exit code where there is one. */
export class Stopped extends Error {
  constructor(code?: number) {
    super(code === undefined ? "it stopped" : `it stopped with code ${code}`);
    this.name = "Stopped";
  }
}

/** Why a server that was asked for is not up, in KOS's words alone: nothing in it is the server's or its program's. */
export class NotUp extends Error {
  constructor(why: string) {
    super(why);
    this.name = "NotUp";
  }

  /** Of a start that failed: what KOS saw of it, or only that it failed. The full reason, which may be the server's, is in Settings. */
  static from(err: unknown): NotUp {
    if (err instanceof Stopped) return new NotUp(err.message);
    return new NotUp(err instanceof McpError && err.code === ErrorCode.RequestTimeout ? "no answer" : "it would not start");
  }
}

/** The most of a server's own words on why it is not connected: they are in its row, the log and a failed call. */
const SAID_MOST = 300;

/** The number the SDK puts before what an error says. */
const NUMBERED = /^(?:MCP error -?\d+: )+/;

/** What a command comes with, for the ones whose own name does not say it. */
const RUNTIMES: ReadonlyMap<string, string> = new Map([["npx", "Node"], ["npm", "Node"], ["node", "Node"], ["uvx", "uv"], ["uv", "uv"], ["docker", "Docker"]]);

/** The program that was not there to start, by what there is to install, or that the system would not run. */
function missingProgram(err: unknown): string | undefined {
  const { code, syscall, path } = (err ?? {}) as { code?: unknown; syscall?: unknown; path?: unknown };
  if (typeof syscall !== "string" || !syscall.startsWith("spawn") || typeof path !== "string") return undefined;
  if (code === "EACCES") return `${path} may not be run`;
  if (code !== "ENOENT") return undefined;
  const runtime = RUNTIMES.get(path);
  return runtime ? `${runtime} is not installed here` : `${path} not found`;
}

/**
 * Why a server is not connected, in a few words. What an HTTP server wrote
 * with its refusal is not among them, as it can hold what it was sent. A
 * JSON-RPC error's message is: whoever shows or logs it scrubs it first.
 */
export function whyNot(err: unknown, withToken: boolean): string {
  if (err instanceof NoSecret) return err.short;
  if (err instanceof TooManyRequests) return err.waitMs === undefined ? "429, too many requests" : `429, try again in ${inWords(err.waitMs)}`;
  if (err instanceof StreamableHTTPError) {
    if (err.code === 401 || err.code === 403) return `${err.code}, ${withToken ? "token refused" : "needs a token"}`;
    return err.code && err.code > 0 ? `HTTP ${err.code}` : "not an MCP server";
  }
  if (err instanceof TypeError) {
    const cause = (err as { cause?: { message?: unknown } }).cause?.message;
    if (cause === "unexpected redirect") return "redirects elsewhere";
    const code = codeOf(err);
    if (code === undefined || UNREACHABLE.has(code)) return "not reachable";
    return `not reachable, ${code}`;
  }
  if (err instanceof McpError && err.code === ErrorCode.RequestTimeout) return "no answer";
  if (wasCut(err)) return "it closed the connection";
  const missing = missingProgram(err);
  if (missing) return missing;
  const said = withoutQueries(err instanceof Error ? err.message : String(err));
  if (!(err instanceof McpError)) return said;
  const plain = withoutUnseen(said.replace(NUMBERED, "").replace(/\s+/g, " "));
  return plain.length > SAID_MOST ? `${plain.slice(0, SAID_MOST)}…` : plain;
}
