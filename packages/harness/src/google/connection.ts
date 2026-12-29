import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { googleSignInUrl } from "@kos/shared";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import type { AccountContext, Call, InstallRun, ProviderAdapter, ServerSpawn, SignInSession } from "../connections/adapter.js";
import { jailedServer, type ServerRun } from "../connections/jail.js";
import { googleKind } from "../connections/registry.js";
import { childEnv, findProgram } from "../sandbox/env.js";
import { WallUnsure } from "../sandbox/jail.js";
import { Refusals } from "../sandbox/refused.js";
import { walledEnv } from "../sandbox/walledenv.js";
import type { SecretsRegistry } from "../secrets/secrets.js";
import { HeldServer } from "../tools/heldserver.js";
import { renderContent, type McpServerConfig } from "../tools/mcp.js";
import { callbackPath, deliverCallback } from "./callback.js";
import { forget, googlePort, otherAccounts, preparePlaces, readAccount, type ServerPlaces, type RevokeFetch } from "./account.js";
import { hasClient, parseClientJson, readClient, storeClient, vaultProblem } from "./client.js";

/**
 * Google as a provider of the owner's connected accounts: Calendar, Gmail,
 * Drive and Docs through the community workspace-mcp server, run with uvx
 * as KOS's other Python servers are, pinned to one release, one server per
 * account.
 *
 * Read-only: every account signs in for the read scopes alone and its
 * server is started with read permissions alone, so no write tool exists
 * to call; one holding any broader scope is not started. KOS never offers
 * the server's own tools to the model: its connections tools call the few
 * reads below and fence what comes back.
 *
 * The server runs in KOS's jail where KOS has one: the network open, every
 * KOS port shut (the sign-in's callback open to the sign-in alone), writes
 * only to its account's folder, the rest of the owner's home and every
 * other account unreadable. Its dependencies are frozen to what was
 * published on the day this release was pinned.
 */

/** The release KOS runs: a newer one changes tools. */
export const WORKSPACE_MCP = "workspace-mcp==2.7.0";
/** Its dependencies as they were when it was pinned: nothing published later is resolved. */
export const RESOLVED_BEFORE = "2026-11-25T00:00:00Z";
/** A file the server reads, at most: an attachment, a download. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** How long the server may take to come up for a sign-in: the first run downloads it, some 400 MB. */
export const SIGN_IN_START_MS = 10 * 60_000;

const G = "https://www.googleapis.com/auth/";

/** The scopes every Google account signs in for: reading mail, calendars, Drive and Docs, and who it is (auth/scopes.py of the pinned release). */
export const GOOGLE_READ_SCOPES: readonly string[] = ["gmail.readonly", "calendar.readonly", "drive.readonly", "documents.readonly"].map((s) => `${G}${s}`);

/** What the server adds to every sign-in to know who signed in. */
const IDENTITY = [`${G}userinfo.email`, `${G}userinfo.profile`, "openid"];

const ALLOWED = new Set([...GOOGLE_READ_SCOPES, ...IDENTITY]);

/** Each service read-only on the server: the scopes it signs in for and the tools it lists. */
export const PERMISSION_ARGS = ["--permissions", "gmail:readonly", "calendar:readonly", "drive:readonly", "docs:readonly"];

export function redirectUri(port: number): string {
  return `http://localhost:${port}/oauth2callback`;
}

/** The sign-in address in the server's answer. */
export function authUrlIn(text: string): string | undefined {
  return googleSignInUrl(/Authorization URL:\s*(https:\/\/accounts\.google\.com\/\S+)/.exec(text)?.[1]);
}

/** What a result asking to sign in says instead: the owner signs in from Settings, never from a link in a chat. */
export const SIGN_IN_AGAIN =
  "This Google account is not signed in, or its sign-in lapsed (a Google app in Testing signs out after 7 days). Nothing was done. The owner reconnects it under Settings > Connections.";

/** The server's own sign-in prompts, at the start of a result or of a tool error naming the tool. */
const SIGN_IN_PROMPT = /^\s*(?:Error calling tool '[a-z_]+': )?\*\*(?:ACTION REQUIRED: Google Authentication Needed|Authentication Required: Token Expired\/Revoked)\b/;

/**
 * A result as the model reads it: the server's sign-in prompt, or any text
 * carrying a Google sign-in address for the owner's own client (should the
 * prompt's wording change), becomes words sending the owner to Settings.
 */
export function presentResult(text: string, clientId?: string): string {
  return asksSignIn(text, clientId) ? SIGN_IN_AGAIN : text;
}

/** Whether a result or tool error is the server's sign-in prompt, or carries a sign-in address for the owner's own client. */
export function asksSignIn(text: string, clientId?: string): boolean {
  // Its own prompt, or KOS's words for it once the server's results were rewritten.
  if (SIGN_IN_PROMPT.test(text) || text === SIGN_IN_AGAIN) return true;
  return !!clientId && /https:\/\/accounts\.google\.com\/o\/oauth2\//.test(text) && (text.includes(`client_id=${clientId}`) || text.includes(`client_id=${encodeURIComponent(clientId)}`));
}

/** The pinned server, as uvx is asked for it. */
function serverArgs(): string[] {
  return ["--exclude-newer", RESOLVED_BEFORE, WORKSPACE_MCP];
}

/** The same environment installed, and only Python's no-op run in it: nothing of the package's executes. */
export function installArgs(): string[] {
  return ["--exclude-newer", RESOLVED_BEFORE, "--from", WORKSPACE_MCP, "python", "-c", "pass"];
}

/**
 * Whether uv has the pinned server's environment in the account's own cache:
 * an environment holding its `workspace-mcp` program (uv writes one whole,
 * then moves it into place). Until it has, the server is not started: run
 * without one, uvx downloads it on start, and a start that fails for want of
 * the network is not tried again until something changes.
 */
export function googleInstalled(places: ServerPlaces): boolean {
  const envs = join(places.home, ".cache", "uv", "archive-v0");
  const pinned = WORKSPACE_MCP.split("==")[1]!;
  try {
    return readdirSync(envs).some((env) => {
      if (!existsSync(join(envs, env, "bin", "workspace-mcp"))) return false;
      // The pinned release only: its package's record in the environment names its version.
      const lib = join(envs, env, "lib");
      return readdirSync(lib).some((py) => existsSync(join(lib, py, "site-packages", `workspace_mcp-${pinned}.dist-info`)));
    });
  } catch {
    return false;
  }
}

/** The server's home, profile and temp: the account's folder, so its uv cache is there too. */
function placeEnv(places: ServerPlaces): Record<string, string> {
  return { HOME: places.home, USERPROFILE: places.home, TMPDIR: places.tmp };
}

/** uvx as the server's home sees it, and uv beside it. */
function uvx(places: ServerPlaces): { program: string | undefined; reads: string[] } {
  const program = findProgram("uvx", childEnv({ home: places.home }).PATH ?? "");
  return { program, reads: program ? [join(dirname(program), "uv")] : [] };
}

/** The server's command for an account: jailed with every KOS port shut but `port`, or in the container. */
export function jailed(places: ServerPlaces, accounts: string, port: number | undefined, args: string[], platform: NodeJS.Platform = process.platform, contained?: boolean): ServerRun {
  const uv = uvx(places);
  return jailedServer(places, {
    program: uv.program,
    install: "uvx (https://docs.astral.sh/uv/)",
    args,
    accounts,
    ...(port !== undefined ? { port } : {}),
    reads: uv.reads.filter((r) => existsSync(r)),
    what: "the Google server",
    platform,
    ...(contained !== undefined ? { contained } : {}),
  });
}

/** What an install or a login is started with: the host's few variables and its own. */
export function installEnv(run: InstallRun): Record<string, string> {
  const env = childEnv({ home: run.env["HOME"] ?? run.cwd }, run.env);
  return run.held ? walledEnv(env) : env;
}

/** Run the program once with nothing on its input, stopped at the time limit or when the signal aborts. Gives what the sandbox refused it. */
export function spawnInstall(run: InstallRun, timeoutMs: number, signal: AbortSignal): Promise<string | undefined> {
  return new Promise((done) => {
    if (signal.aborted) return done(undefined);
    const child: ChildProcess = spawn(run.command, run.args, { cwd: run.cwd, env: installEnv(run), stdio: ["ignore", "ignore", "pipe"] });
    const refusals = new Refusals(run.cwd);
    child.stderr!.on("data", (chunk: Buffer) => refusals.hear(chunk));
    const stop = (): void => void child.kill("SIGKILL");
    const timer = setTimeout(stop, timeoutMs);
    signal.addEventListener("abort", stop, { once: true });
    const end = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      done(run.held ? refusals.said(child.exitCode) : undefined);
    };
    child.on("error", end);
    child.on("close", end);
    // One it left running may hold its output open.
    child.on("exit", () => setTimeout(end, 1_000).unref());
  });
}

/** The sign-in server, spawned as the tool server is, with the same environment hygiene. */
async function spawnAuthSession(config: McpServerConfig, signal: AbortSignal): Promise<SignInSession> {
  const env = config.env ?? {};
  const client = new Client({ name: "kos", version: "1.0.0" });
  await client.connect(
    new (config.held ? HeldServer : StdioClientTransport)({
      command: config.command!,
      args: config.args ?? [],
      env: childEnv({ home: env["HOME"] ?? config.cwd! }, env),
      ...(config.cwd ? { cwd: config.cwd } : {}),
      stderr: "ignore",
    }),
    { timeout: SIGN_IN_START_MS, signal },
  );
  return {
    start: async () => {
      // "default" asks without a hint: Google names the account it signed in, and the token file is written under that address.
      const email = env["USER_GOOGLE_EMAIL"] || "default";
      const result = await client.callTool({ name: "start_google_auth", arguments: { service_name: "Google Workspace", user_google_email: email } });
      const said = renderContent(result.content);
      const url = authUrlIn(said);
      if (!url) throw new Error(`the Google server gave no sign-in address${said.trim() ? `: ${said.trim().slice(0, 300)}` : ""}`);
      return { url };
    },
    close: () => client.close(),
  };
}

export interface GoogleProviderOptions {
  secrets: SecretsRegistry;
  /** Where Google sends the browser back after a sign-in; KOS_GOOGLE_PORT moves it. */
  port?: number;
  /** For revoking at Google. Defaults to fetch. */
  fetch?: RevokeFetch;
  /** Bring up a server for a sign-in. Defaults to spawning it; a test supplies one. */
  authSession?: (config: McpServerConfig, signal: AbortSignal) => Promise<SignInSession>;
  platform?: NodeJS.Platform;
  contained?: boolean;
}

/** An id as Gmail and Drive give them: nothing a path or a query could be made of. */
const GOOGLE_ID = /^[A-Za-z0-9_-]{1,200}$/;

function googleId(id: string, what: string): string {
  if (!GOOGLE_ID.test(id)) throw new Error(`${id} is not a ${what} id; take it from a search's answer`);
  return id;
}

export function createGoogleProvider(options: GoogleProviderOptions): ProviderAdapter {
  const { secrets } = options;
  const port = options.port ?? googlePort();
  const revokeFetch = (): RevokeFetch => options.fetch ?? (fetch as unknown as RevokeFetch);

  /**
   * What the server is started with. Its home, working folder, temp, logs
   * and downloads are the account's folder; it may not read local files to
   * upload them; it never opens a browser itself (BROWSER runs `true`, which
   * Python takes as opened); it uses only the account's own address; and its
   * own sign-in tool is withheld from everyone but a sign-in.
   */
  function spawnConfig(context: AccountContext, signIn: boolean): ServerSpawn {
    const client = readClient(secrets);
    if (!client) throw new Error(`Google's OAuth client is not in the vault${vaultProblem(secrets) ? `: ${vaultProblem(secrets)}` : ""}`);
    const { places, account, accounts } = context;
    preparePlaces(places);
    const args = [...serverArgs(), "--single-user", ...PERMISSION_ARGS, ...(signIn ? [] : ["--disabled-tools", "start_google_auth"])];
    // Only a sign-in may bind the callback: a tool server whose sign-in lapsed answers that it did, never starts one of its own.
    const run = jailed(places, accounts, signIn ? port : undefined, args, options.platform, options.contained);
    const config: McpServerConfig = {
      command: run.command,
      args: run.args,
      cwd: places.home,
      env: {
        ...placeEnv(places),
        GOOGLE_OAUTH_CLIENT_ID: client.id,
        GOOGLE_OAUTH_CLIENT_SECRET: client.secret,
        GOOGLE_OAUTH_REDIRECT_URI: redirectUri(port),
        WORKSPACE_MCP_PORT: String(port),
        WORKSPACE_MCP_CREDENTIALS_DIR: places.credentials,
        WORKSPACE_MCP_LOG_DIR: places.logs,
        WORKSPACE_MCP_LOG_LEVEL: "WARNING",
        WORKSPACE_ATTACHMENT_DIR: places.attachments,
        WORKSPACE_MCP_MAX_FILE_BYTES: String(MAX_FILE_BYTES),
        WORKSPACE_MCP_DISABLE_LOCAL_FILES: "true",
        OAUTHLIB_INSECURE_TRANSPORT: "1",
        BROWSER: "true",
        ...(account.address ? { USER_GOOGLE_EMAIL: account.address } : {}),
      },
      untrusted: true,
      ...(run.jail === "kos" ? { held: true } : {}),
      hidden: true,
      results: (text) => presentResult(text, client.id),
    };
    return { config, jail: run.jail, ...(run.problem ? { problem: run.problem } : {}) };
  }

  /** The install, jailed, or why it cannot be: no uvx, or no jail on this computer. */
  function installRun(context: AccountContext): { run?: InstallRun; problem?: string; unsure?: WallUnsure } {
    preparePlaces(context.places);
    let run: ServerRun;
    try {
      run = jailed(context.places, context.accounts, undefined, installArgs(), options.platform, options.contained);
    } catch (err) {
      return { problem: err instanceof Error ? err.message : String(err), ...(err instanceof WallUnsure ? { unsure: err } : {}) };
    }
    if (run.jail === "none") return { problem: run.problem ?? "this computer has no jail for it" };
    return { run: { command: run.command, args: run.args, cwd: context.places.home, env: { ...placeEnv(context.places), BROWSER: "true" }, ...(run.jail === "kos" ? { held: true } : {}) } };
  }

  const call = (c: Call, tool: string, address: string, args: Record<string, unknown>): Promise<string> => c(tool, { ...args, user_google_email: address });

  return {
    provider: "google",
    name: "Google",
    clientId: () => readClient(secrets)?.id,
    hasClient: () => hasClient(secrets),
    clientProblem: () => (hasClient(secrets) ? undefined : (vaultProblem(secrets) ?? "Google's OAuth client is not imported yet")),
    importClient(raw) {
      const client = parseClientJson(raw, redirectUri(port));
      storeClient(secrets, client);
      return { id: client.id };
    },
    readSignIn(places, address) {
      const found = readAccount(places, address ?? undefined);
      return found ? { address: found.email.toLowerCase(), scopes: found.scopes, refreshable: found.refreshable, savedAt: found.savedAt, kind: googleKind(found.email) } : undefined;
    },
    strangers(places, address) {
      return address ? otherAccounts(places, address) : [];
    },
    excess: (scopes) => scopes.filter((s) => !ALLOWED.has(s)),
    server(context) {
      if (!googleInstalled(context.places)) {
        // Installed only in the jail: where there is none, it never will be, and the account says why rather than waiting.
        const { problem, unsure } = installRun(context);
        if (unsure) throw unsure;
        throw new Error(problem ? `the Google server cannot run here: KOS installs and runs it only in its jail, and ${problem}` : "the Google server is not installed in this account's folder yet");
      }
      return spawnConfig(context, false);
    },
    installed: (context) => googleInstalled(context.places),
    install: (context) => installRun(context).run,
    pastedReturn: {
      check: (pasted, signInUrl) => callbackPath(pasted, port, signInUrl),
      deliver: async (path, signal) => (await deliverCallback(port, path, signal)).ok,
    },
    async signIn(context, signal) {
      const { config } = spawnConfig(context, true);
      return (options.authSession ?? spawnAuthSession)(config, signal);
    },
    async forget(places, { only, revoke }) {
      const done = await forget(places, revokeFetch(), only, revoke);
      return { accounts: done.accounts, revoked: revoke ? done.revoked : null };
    },
    present: (text) => presentResult(text, readClient(secrets)?.id),
    signedOut: (text) => asksSignIn(text, readClient(secrets)?.id),
    reads: {
      mailSearch: (c, { address, query, max }) => call(c, "search_gmail_messages", address, { query: query || "in:inbox", page_size: max }),
      mailRead: (c, { address, id }) => call(c, "get_gmail_message_content", address, { message_id: googleId(id, "message") }),
      calendars: (c, { address }) => call(c, "list_calendars", address, {}),
      filesSearch: (c, { address, query, max }) => call(c, "search_drive_files", address, { query, page_size: max }),
      fileRead: (c, { address, id }) => call(c, "get_drive_file_content", address, { file_id: googleId(id, "file") }),
    },
  };
}
