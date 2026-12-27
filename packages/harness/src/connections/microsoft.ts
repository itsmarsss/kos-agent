import { spawn } from "node:child_process";
import { createDecipheriv } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";

import { preparePlaces, regularFiles, type ServerPlaces } from "../google/account.js";
import { installEnv } from "../google/connection.js";
import { childEnv, findProgram } from "../sandbox/env.js";
import { WallUnsure } from "../sandbox/jail.js";
import type { SecretsRegistry } from "../secrets/secrets.js";
import type { Vault } from "../secrets/vault.js";
import type { McpServerConfig } from "../tools/mcp.js";
import type { AccountContext, Call, InstallRun, ProviderAdapter, ServerSpawn, SignInEnd, SignInSession, SignInStart } from "./adapter.js";
import { installRoot, jailedServer, type ServerRun } from "./jail.js";
import type { AccountKind, AccountRecord, SignIn } from "./types.js";

/**
 * Microsoft as a provider of the owner's connected accounts, personal and
 * work or school alike: Outlook mail, calendars and OneDrive through
 * Softeria's ms-365-mcp-server, pinned to one release and installed per
 * account with no install scripts and nothing published after the pin.
 *
 * Read-only by construction. The server is started, and its sign-in run,
 * with --read-only, a tool list anchored to eighteen GET tools, and
 * --allowed-scopes naming the four read scopes, so it asks Microsoft for
 * User.Read, Mail.Read, Calendars.Read and Files.Read alone (MSAL adds
 * openid, profile and offline_access itself). An account whose token holds
 * anything more is not started. Its own sign-in, logout and account tools
 * are not registered in read-only mode; none of its tools is offered to
 * the model in any case.
 *
 * The sign-in is Microsoft's device code: the owner opens
 * microsoft.com/devicelogin and types the code shown. A personal account
 * signs in against the consumers authority and a work or school one
 * against organizations, since a personal refresh token got through
 * /common no longer refreshes. A tenant whose admin has not approved KOS
 * refuses the sign-in (AADSTS65001, 90094, 90095): the account waits for
 * the admin, with the address the owner forwards to them.
 *
 * Tokens are kept by the server in the account's credentials folder,
 * encrypted with a key file beside them (never the Keychain), which the
 * jail keeps from every other program.
 */

export const MS_PACKAGE = "@softeria/ms-365-mcp-server";
/** The release KOS runs: the last on MCP SDK v1, published 2026-11-23. */
export const MS_VERSION = "0.190.5";
/** The release's tarball as the registry published it (dist.integrity of 0.190.5): an install whose tarball differs is not run. */
export const MS_INTEGRITY = "sha512-HQSxLcTH6JrpTQ0tb9lqCteam6VlV6Tis0YZud/IOBEasAy1WM+wpC9bnA5OrO3A2c1l4T4pmPayHRP6xgaCTA==";
/** Its dependencies as npm resolved them the day after the pin: nothing published later. */
export const MS_BEFORE = "2026-11-24T00:00:00Z";
export const MICROSOFT_HARNESS = "microsoft";
export const MICROSOFT_CLIENT_LABEL = "Microsoft app registration";

/** The tools the server lists, anchored: GET reads of the owner's own mail, calendars, files and profile. */
export const MS_TOOLS = [
  "get-current-user",
  "list-mail-messages",
  "list-mail-folders",
  "list-mail-folder-messages",
  "get-mail-message",
  "list-mail-attachments",
  "read-mail-text",
  "list-calendars",
  "get-calendar-view",
  "get-specific-calendar-view",
  "list-calendar-events",
  "get-calendar-event",
  "list-drives",
  "get-drive-root-item",
  "list-folder-files",
  "get-drive-item",
  "search-onedrive-files",
  "download-bytes",
] as const;

export const MS_TOOL_PATTERN = `^(${MS_TOOLS.join("|")})$`;

/** The scopes a Microsoft account signs in for. */
export const MS_READ_SCOPES = ["User.Read", "Mail.Read", "Calendars.Read", "Files.Read"] as const;

/** What MSAL adds to every sign-in on its own. */
const MSAL_ADDS = ["openid", "profile", "offline_access", "email"];

const ALLOWED = new Set([...MS_READ_SCOPES, ...MSAL_ADDS].map((s) => s.toLowerCase()));

/** Every flag the server and its sign-in are run with: the same, so the sign-in consents to nothing the server would not ask for. */
export function serverFlags(address: string | null): string[] {
  return ["--read-only", "--enabled-tools", MS_TOOL_PATTERN, "--allowed-scopes", MS_READ_SCOPES.join(" "), ...(address ? ["--expected-username", address] : [])];
}

/** The tenant a personal account's token is issued in. */
export const CONSUMERS_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";

/** The authority an account signs in against: its own tenant once known, else by the kind the owner chose. */
export function authorityOf(account: Pick<AccountRecord, "kind" | "tenant">): string {
  if (account.tenant && account.tenant !== CONSUMERS_TENANT && GUID.test(account.tenant)) return account.tenant;
  return account.kind === "work" ? "organizations" : "consumers";
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The app registration's id, from what the owner pasted: the id itself, or `{ clientId }` / `{ appId }`. */
export function parseMicrosoftClient(raw: unknown): string {
  const value = typeof raw === "string" ? raw : raw && typeof raw === "object" ? ((raw as Record<string, unknown>).clientId ?? (raw as Record<string, unknown>).appId) : undefined;
  const id = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!GUID.test(id)) throw new Error("that is not a Microsoft app registration's id: copy the Application (client) ID from the app's Overview in the Azure portal");
  return id;
}

function openVault(secrets: SecretsRegistry): Vault | undefined {
  const vault = secrets.attached();
  return vault?.status().state === "ready" ? vault : undefined;
}

function vaultProblem(secrets: SecretsRegistry): string | undefined {
  const state = secrets.attached()?.status().state;
  if (state === "ready") return undefined;
  if (state === "locked") return "the vault is locked; open it under Settings > Permissions > Secrets";
  return "there is no vault yet; make one under Settings > Permissions > Secrets";
}

/** The registration's id from the vault, while it is open: a public client has no secret, so the id is all there is. */
export function readMicrosoftClient(secrets: SecretsRegistry): string | undefined {
  const vault = openVault(secrets);
  const meta = vault?.harness(MICROSOFT_HARNESS);
  return vault && meta ? vault.value(meta.handle, "token") : undefined;
}

export function storeMicrosoftClient(secrets: SecretsRegistry, id: string): void {
  const vault = openVault(secrets);
  if (!vault) throw new Error(`cannot keep the Microsoft app registration: ${vaultProblem(secrets)}`);
  const values = { token: id };
  const kept = vault.harness(MICROSOFT_HARNESS);
  if (kept) vault.update(kept.handle, { values });
  else vault.add({ label: MICROSOFT_CLIENT_LABEL, kind: "apikey", values, use: { harness: MICROSOFT_HARNESS } });
}

/** Where the server keeps an account's sign-in: its encrypted token cache, the key beside it, and the account it selected. */
export function msFiles(places: ServerPlaces): { cache: string; key: string; selected: string } {
  return { cache: join(places.credentials, "token-cache.json"), key: join(places.credentials, ".cache-key"), selected: join(places.credentials, "selected-account.json") };
}

/** The server's entry point in the account's own install. */
export function msEntry(places: ServerPlaces): string {
  return join(msInstallDir(places), "node_modules", ...MS_PACKAGE.split("/"), "dist", "index.js");
}

/** The account's install, where npm puts it. */
export function msInstallDir(places: ServerPlaces): string {
  return join(places.home, "server");
}

/**
 * Whether the pinned release is installed in the account's folder: its
 * version, and the tarball npm checked it against (npm's own record of the
 * install) the one pinned here, so a registry that served another under
 * the same version is refused.
 */
export function msInstalled(places: ServerPlaces): boolean {
  try {
    const pkg = JSON.parse(readNoFollow(join(dirname(dirname(msEntry(places))), "package.json"))) as { version?: unknown };
    const lock = JSON.parse(readNoFollow(join(msInstallDir(places), "node_modules", ".package-lock.json"))) as { packages?: Record<string, { version?: unknown; integrity?: unknown }> };
    const entry = lock.packages?.[`node_modules/${MS_PACKAGE}`];
    return pkg.version === MS_VERSION && entry?.version === MS_VERSION && entry.integrity === MS_INTEGRITY && existsSync(msEntry(places));
  } catch {
    return false;
  }
}

/** A file's text, read only when it is a lone regular file reached without following a link. */
function readNoFollow(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) throw new Error(`${path} is not a file of its own`);
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

/** The token cache as MSAL wrote it, decrypted with the key file beside it (aes-256-gcm, the server's envelope v2). */
export function readTokenCache(places: ServerPlaces): Record<string, unknown> | undefined {
  const files = msFiles(places);
  let raw: string;
  let keyText: string;
  try {
    raw = readNoFollow(files.cache);
    keyText = readNoFollow(files.key);
  } catch {
    return undefined;
  }
  try {
    const envelope = JSON.parse(raw) as { _cacheEnvelope?: unknown; v?: unknown; alg?: unknown; iv?: unknown; tag?: unknown; data?: unknown };
    if (envelope._cacheEnvelope !== true || envelope.v !== 2 || envelope.alg !== "A256GCM" || typeof envelope.iv !== "string" || typeof envelope.tag !== "string" || typeof envelope.data !== "string") return undefined;
    const key = Buffer.from(keyText.trim(), "base64");
    if (key.length !== 32) return undefined;
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64"));
    decipher.setAAD(Buffer.from("ms365:v2:A256GCM:token-cache", "utf8"));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
    const text = Buffer.concat([decipher.update(Buffer.from(envelope.data, "base64")), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

interface CachedAccount {
  home: string;
  username: string;
  realm: string;
}

const entries = (cache: Record<string, unknown>, section: string): Record<string, unknown>[] => {
  const v = cache[section];
  return v && typeof v === "object" ? Object.values(v as Record<string, unknown>).filter((e): e is Record<string, unknown> => !!e && typeof e === "object") : [];
};

function accountsIn(cache: Record<string, unknown>): CachedAccount[] {
  return entries(cache, "Account")
    .map((a) => ({ home: String(a.home_account_id ?? ""), username: String(a.username ?? "").toLowerCase(), realm: String(a.realm ?? "") }))
    .filter((a) => a.home && a.username.includes("@"));
}

/** A scope as Microsoft writes it, without the Graph prefix, lower case. */
const bare = (scope: string): string => scope.replace(/^https:\/\/graph\.microsoft\.com\//i, "").toLowerCase();

/** The sign-in a cache holds for an address (or its only account), never a token. */
export function signInFrom(cache: Record<string, unknown>, address: string | null, savedAt: number): SignIn | undefined {
  const accounts = accountsIn(cache);
  const account = address ? accounts.find((a) => a.username === address.toLowerCase()) : accounts[0];
  if (!account) return undefined;
  const mine = (e: Record<string, unknown>): boolean => e.home_account_id === account.home;
  const scopes = [...new Set(entries(cache, "AccessToken").filter(mine).flatMap((t) => String(t.target ?? "").split(/\s+/).filter(Boolean)))].sort();
  const kind: AccountKind = account.realm === CONSUMERS_TENANT ? "personal" : "work";
  return { address: account.username, scopes, refreshable: entries(cache, "RefreshToken").some(mine), savedAt, tenant: account.realm, kind };
}

/** A tenant refusing KOS until its admin approves: the codes Microsoft gives for consent an ordinary member cannot grant. */
const ADMIN = /\bAADSTS(65001|90094|90095|90008)\b|admin(istrator)?\s+(consent|approval)|need admin approval/i;

/** How a login process ended, from its exit code and what it said. */
export function loginEnd(code: number | null, said: string): SignInEnd {
  if (code === 0) {
    const verdict = /\{"success":(true|false)[^\n]*\}/.exec(said);
    if (!verdict || verdict[1] === "true") return { ok: true };
    return { ok: false, message: "Microsoft signed in, but reading the account's profile failed" };
  }
  if (ADMIN.test(said)) return { ok: false, admin: true, message: "the organization's admin must approve KOS before this account can connect" };
  const aad = /\bAADSTS\d{5,6}\b/.exec(said)?.[0];
  if (/expired_token|code_expired|expired/i.test(said)) return { ok: false, message: "the code was not entered in time; start the sign-in again" };
  if (/authorization_declined|declined/i.test(said)) return { ok: false, message: "the sign-in was declined in the browser" };
  return { ok: false, message: `Microsoft did not complete the sign-in${aad ? ` (${aad})` : ""}` };
}

/** The device-login page and code in MSAL's message, only on Microsoft's own hosts. */
export function deviceCodeIn(text: string): SignInStart | undefined {
  const url = /(https:\/\/(?:www\.)?microsoft\.com\/devicelogin|https:\/\/login\.microsoft\.com\/device)\b/.exec(text)?.[1];
  const code = /\bcode\s+([A-Z0-9]{6,12})\b/.exec(text)?.[1];
  return url && code ? { url, code } : undefined;
}

/** The redirect an admin is sent back to after approving: the native client page every public registration lists. */
export const NATIVE_REDIRECT = "https://login.microsoftonline.com/common/oauth2/nativeclient";

/** The address a tenant's admin opens to approve KOS's read scopes for everyone in it. */
export function adminConsentUrl(clientId: string, tenant: string | null): string {
  const where = tenant && GUID.test(tenant) && tenant !== CONSUMERS_TENANT ? tenant : "organizations";
  const scope = MS_READ_SCOPES.map((s) => `https://graph.microsoft.com/${s}`).join(" ");
  return `https://login.microsoftonline.com/${where}/v2.0/adminconsent?${new URLSearchParams({ client_id: clientId, scope, redirect_uri: NATIVE_REDIRECT }).toString()}`;
}

/** What the server's tools answer when the account's sign-in lapsed. */
const SIGNED_OUT = /\b(no valid token|not logged in|login required|no accounts found|please log ?in first|interaction_required|invalid_grant|AADSTS70043|AADSTS700082)\b/i;

export const MS_SIGN_IN_AGAIN = "This Microsoft account is not signed in, or its sign-in lapsed. Nothing was done. The owner reconnects it under Settings > Connections.";

/** One login process: what it printed, and its end. */
export interface LoginProcess {
  output: (listener: (text: string) => void) => void;
  exited: Promise<{ code: number | null; said: string }>;
  kill(): void;
}

export type LoginSpawn = (run: InstallRun) => LoginProcess;

/** The login, spawned with the server's own environment hygiene; what it prints is read, nothing is written to it. */
export function spawnLogin(run: InstallRun): LoginProcess {
  const child = spawn(run.command, run.args, { cwd: run.cwd, env: installEnv(run), stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  const listeners: ((text: string) => void)[] = [];
  const take = (chunk: Buffer): void => {
    // Bounded: a login says a few lines.
    if (said.length < 64_000) said += chunk.toString("utf8");
    for (const l of listeners) l(said);
  };
  child.stdout?.on("data", take);
  child.stderr?.on("data", take);
  const exited = new Promise<{ code: number | null; said: string }>((done) => {
    child.on("error", () => done({ code: null, said }));
    child.on("exit", (code) => done({ code, said }));
  });
  return { output: (l) => listeners.push(l), exited, kill: () => void child.kill("SIGKILL") };
}

export interface MicrosoftProviderOptions {
  secrets: SecretsRegistry;
  /** Run a login. Defaults to spawning it; a test supplies a stand-in. */
  login?: LoginSpawn;
  platform?: NodeJS.Platform;
  contained?: boolean;
  /** The node that runs the server; this host's own by default. */
  node?: string;
}

/** Graph ids as Microsoft gives them: base64url with `=` and OneDrive's `!`; nothing a path could be made of. */
const GRAPH_ID = /^[A-Za-z0-9_=!.-]{1,400}$/;

function graphId(id: string, what: string): string {
  if (!GRAPH_ID.test(id)) throw new Error(`${id} is not a ${what} id; take it from a search's answer`);
  return id;
}

/** A OneDrive file as KOS names it: its drive and its item, `<drive>/<item>`. */
function fileId(id: string): { drive: string; item: string } {
  const [drive, item, ...rest] = id.split("/");
  if (!drive || !item || rest.length) throw new Error(`${id} is not a file id; take it from a files search's answer (it looks like <drive>/<item>)`);
  return { drive: graphId(drive, "drive"), item: graphId(item, "file") };
}

/** Text files read whole, at most this big. */
const FILE_TEXT_MAX = 2 * 1024 * 1024;
const TEXTISH = /^(text\/|application\/(json|xml|csv|x-yaml|yaml|markdown))/;

function json(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const values = (text: string): Record<string, unknown>[] => {
  const v = json(text).value;
  return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];
};

const s = (v: unknown): string => (typeof v === "string" ? v : "");

function sender(m: Record<string, unknown>): string {
  const a = (m.from as { emailAddress?: { name?: unknown; address?: unknown } } | undefined)?.emailAddress;
  return [s(a?.name), s(a?.address) ? `<${s(a?.address)}>` : ""].filter(Boolean).join(" ");
}

/** A search's messages as lines KOS can act on: id, when, from, subject, preview. */
export function mailLines(text: string): string {
  const found = values(text);
  if (!found.length) return json(text).error ? `Microsoft answered with an error: ${String(json(text).error).slice(0, 200)}` : "No messages found.";
  return [`${found.length} message${found.length === 1 ? "" : "s"}:`, ...found.map((m) => `- id: ${s(m.id)}\n  received: ${s(m.receivedDateTime)}\n  from: ${sender(m)}\n  subject: ${s(m.subject)}\n  preview: ${s(m.bodyPreview).replace(/\s+/g, " ").slice(0, 300)}`)].join("\n");
}

export function createMicrosoftProvider(options: MicrosoftProviderOptions): ProviderAdapter {
  const { secrets } = options;
  const node = (): string | undefined => options.node ?? process.execPath;

  /** The server's environment: its own folders, the registration, the account's authority, no Keychain, nothing of the host's beyond childEnv's list. */
  function env(context: AccountContext, clientId: string): Record<string, string> {
    const { places, account } = context;
    const files = msFiles(places);
    return {
      HOME: places.home,
      USERPROFILE: places.home,
      TMPDIR: places.tmp,
      MS365_MCP_CLIENT_ID: clientId,
      MS365_MCP_TENANT_ID: authorityOf(account),
      MS365_MCP_USE_KEYTAR: "false",
      MS365_MCP_TOKEN_CACHE_PATH: files.cache,
      MS365_MCP_SELECTED_ACCOUNT_PATH: files.selected,
      MS365_MCP_LOG_DIR: places.logs,
      MS365_MCP_AUDIT_LOG: "false",
    };
  }

  function run(context: AccountContext, args: string[]): ServerRun {
    const program = node();
    return jailedServer(context.places, {
      program,
      install: "node",
      args,
      accounts: context.accounts,
      reads: program ? [installRoot(program)] : [],
      what: "the Microsoft server",
      ...(options.platform ? { platform: options.platform } : {}),
      ...(options.contained !== undefined ? { contained: options.contained } : {}),
    });
  }

  /** npm's install of the pinned server, jailed, or why it cannot be: no npm, or no jail on this computer. */
  function installRun(context: AccountContext): { run?: InstallRun; problem?: string; unsure?: WallUnsure } {
    preparePlaces(context.places);
    const npm = findProgram("npm", childEnv({ home: context.places.home }).PATH ?? "");
    let r: ServerRun;
    try {
      r = jailedServer(context.places, {
        program: npm,
        install: "npm",
        args: ["install", "--prefix", msInstallDir(context.places), "--ignore-scripts", "--omit=optional", "--omit=dev", "--no-audit", "--no-fund", "--before", MS_BEFORE, `${MS_PACKAGE}@${MS_VERSION}`],
        accounts: context.accounts,
        reads: [...(npm ? [installRoot(npm)] : []), ...(node() ? [installRoot(node()!)] : [])],
        what: "installing the Microsoft server",
        ...(options.platform ? { platform: options.platform } : {}),
        ...(options.contained !== undefined ? { contained: options.contained } : {}),
      });
    } catch (err) {
      return { problem: err instanceof Error ? err.message : String(err), ...(err instanceof WallUnsure ? { unsure: err } : {}) };
    }
    if (r.jail === "none") return { problem: r.problem ?? "this computer has no jail for it" };
    return { run: { command: r.command, args: r.args, cwd: context.places.home, env: { HOME: context.places.home, USERPROFILE: context.places.home, TMPDIR: context.places.tmp, npm_config_cache: join(context.places.home, ".npm"), npm_config_update_notifier: "false" }, ...(r.jail === "kos" ? { held: true } : {}) } };
  }

  function clientOrThrow(): string {
    const id = readMicrosoftClient(secrets);
    if (!id) throw new Error(`the Microsoft app registration is not in the vault${vaultProblem(secrets) ? `: ${vaultProblem(secrets)}` : ""}`);
    return id;
  }

  async function drives(c: Call): Promise<string> {
    const drive = values(await c("list-drives", { $select: "id,driveType,name" }))[0];
    if (!drive || !s(drive.id)) throw new Error("this account has no OneDrive");
    return graphId(s(drive.id), "drive");
  }

  return {
    provider: "microsoft",
    name: "Microsoft",
    clientId: () => readMicrosoftClient(secrets),
    hasClient: () => openVault(secrets)?.harness(MICROSOFT_HARNESS) !== undefined,
    clientProblem: () => (openVault(secrets)?.harness(MICROSOFT_HARNESS) ? undefined : (vaultProblem(secrets) ?? "the Microsoft app registration is not added yet")),
    importClient(raw) {
      const id = parseMicrosoftClient(raw);
      storeMicrosoftClient(secrets, id);
      return { id };
    },
    readSignIn(places, address) {
      const cache = readTokenCache(places);
      if (!cache) return undefined;
      let savedAt = 0;
      try {
        savedAt = lstatSync(msFiles(places).cache).mtimeMs;
      } catch {
        return undefined;
      }
      return signInFrom(cache, address, savedAt);
    },
    strangers(places, address) {
      const cache = address ? readTokenCache(places) : undefined;
      return cache ? accountsIn(cache).map((a) => a.username).filter((u) => u !== address!.toLowerCase()) : [];
    },
    excess: (scopes) => scopes.filter((scope) => !ALLOWED.has(bare(scope))),
    server(context): ServerSpawn {
      const clientId = clientOrThrow();
      preparePlaces(context.places);
      if (!msInstalled(context.places)) {
        // Installed only in the jail: where there is none, it never will be, and the account says why rather than waiting.
        const { problem, unsure } = installRun(context);
        if (unsure) throw unsure;
        throw new Error(problem ? `the Microsoft server cannot run here: KOS installs and runs it only in its jail, and ${problem}` : "the Microsoft server is not installed in this account's folder yet");
      }
      const r = run(context, [msEntry(context.places), ...serverFlags(context.account.address)]);
      const config: McpServerConfig = {
        command: r.command,
        args: r.args,
        cwd: context.places.home,
        env: env(context, clientId),
        untrusted: true,
        ...(r.jail === "kos" ? { held: true } : {}),
        hidden: true,
        results: (text) => (SIGNED_OUT.test(text) ? MS_SIGN_IN_AGAIN : text),
      };
      return { config, jail: r.jail, ...(r.problem ? { problem: r.problem } : {}) };
    },
    installed: (context) => msInstalled(context.places),
    install(context) {
      if (msInstalled(context.places)) return undefined;
      // Whatever is there is not the pinned release (another version, another tarball, a partial install): started over.
      const { run: install } = installRun(context);
      if (install) rmSync(msInstallDir(context.places), { recursive: true, force: true });
      return install;
    },
    async signIn(context, signal): Promise<SignInSession> {
      const clientId = clientOrThrow();
      if (!msInstalled(context.places)) throw new Error("the Microsoft server did not install; check the network and try again");
      const r = run(context, [msEntry(context.places), "--login", ...serverFlags(context.account.address)]);
      const proc = (options.login ?? spawnLogin)({ command: r.command, args: r.args, cwd: context.places.home, env: env(context, clientId), ...(r.jail === "kos" ? { held: true } : {}) });
      signal.addEventListener("abort", () => proc.kill(), { once: true });
      const ended = proc.exited.then(({ code, said }) => loginEnd(code, said));
      return {
        start: () =>
          new Promise<SignInStart>((resolve, reject) => {
            proc.output((text) => {
              const found = deviceCodeIn(text);
              if (found) resolve(found);
            });
            void proc.exited.then(({ code, said }) => {
              const end = loginEnd(code, said);
              reject(new Error(end.ok ? "Microsoft gave no sign-in code" : end.message));
            });
          }),
        ended,
        close: async () => proc.kill(),
      };
    },
    async forget(places) {
      const files = msFiles(places);
      const accounts = (() => {
        const cache = readTokenCache(places);
        return cache ? accountsIn(cache).map((a) => a.username) : [];
      })();
      // Microsoft has no revoke a public client can call; deleting the cache and its key ends KOS's hold. The owner removes the app's consent in their account.
      const lone = new Set(regularFiles(places.credentials));
      for (const file of [files.cache, files.key, files.selected]) {
        const name = file.slice(places.credentials.length + 1);
        if (!lone.has(name)) continue;
        try {
          unlinkSync(file);
        } catch {
          // Gone already.
        }
      }
      return { accounts, revoked: null };
    },
    adminConsentUrl(account) {
      const id = readMicrosoftClient(secrets);
      return id ? adminConsentUrl(id, account.tenant) : undefined;
    },
    present: (text) => (SIGNED_OUT.test(text) ? MS_SIGN_IN_AGAIN : text),
    signedOut: (text) => text === MS_SIGN_IN_AGAIN || SIGNED_OUT.test(text),
    reads: {
      async mailSearch(c, { query, max }) {
        const select = "id,subject,from,receivedDateTime,bodyPreview,isRead,hasAttachments";
        const args: Record<string, unknown> = query.trim() ? { $search: `"${query.replace(/"/g, "")}"`, $top: max, $select: select } : { $top: max, $select: select, $orderby: "receivedDateTime desc" };
        return mailLines(await c("list-mail-messages", args));
      },
      mailRead: (c, { id }) => c("read-mail-text", { messageIds: [graphId(id, "message")], maxChars: 20_000 }),
      calendars: (c) => c("list-calendars", { $select: "id,name,isDefaultCalendar,canEdit" }),
      async filesSearch(c, { query, max }) {
        const drive = await drives(c);
        const found = values(await c("search-onedrive-files", { driveId: drive, q: query.replace(/'/g, ""), $top: max, $select: "id,name,size,lastModifiedDateTime,webUrl,file,folder" }));
        if (!found.length) return "No files found.";
        return [`${found.length} file${found.length === 1 ? "" : "s"}:`, ...found.map((f) => `- id: ${drive}/${s(f.id)}\n  name: ${s(f.name)}\n  modified: ${s(f.lastModifiedDateTime)}\n  size: ${typeof f.size === "number" ? f.size : "?"}${f.folder ? "\n  folder" : ""}`)].join("\n");
      },
      async fileRead(c, { id }) {
        const { drive, item } = fileId(id);
        const meta = json(await c("get-drive-item", { driveId: drive, driveItemId: item, $select: "id,name,size,file,folder,lastModifiedDateTime" }));
        const mime = s((meta.file as { mimeType?: unknown } | undefined)?.mimeType);
        const size = typeof meta.size === "number" ? meta.size : Infinity;
        if (meta.folder) return `${s(meta.name)} is a folder.`;
        if (!TEXTISH.test(mime) || size > FILE_TEXT_MAX) return `${s(meta.name)} (${mime || "unknown type"}, ${Number.isFinite(size) ? `${size} bytes` : "size unknown"}) is not a text file KOS reads here; the owner can open it in OneDrive.`;
        const bytes = json(await c("download-bytes", { target: `/drives/${drive}/items/${item}/content` }));
        const data = s(bytes.contentBytes);
        return `${s(meta.name)}:\n${Buffer.from(data, "base64").toString("utf8")}`;
      },
    },
  };
}
