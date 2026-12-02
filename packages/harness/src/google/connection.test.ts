import { spawnSync } from "node:child_process";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ToolRegistry } from "../agent/registry.js";

import { SecretsRegistry } from "../secrets/secrets.js";
import { Vault } from "../secrets/vault.js";
import { createMcpModule, type McpServerConfig } from "../tools/mcp.js";
import { LOG_MAX_BYTES, forget, googlePlaces, preparePlaces, readAccount, readSettingsFile, writeSettingsFile } from "./account.js";
import { GOOGLE_HARNESS } from "./client.js";
import { GOOGLE_SERVER, GoogleConnection, RESOLVED_BEFORE, SIGN_IN_AGAIN, WORKSPACE_MCP, jailed, missingScopes, permissionArgs, presentResult, scopesFor, spawnWarm, installArgs, warmRun, type AuthSession, type WarmRun } from "./connection.js";

const CLIENT = { installed: { client_id: "123-abc.apps.googleusercontent.com", client_secret: "GOCSPX-not-a-real-secret-0000" } };
const URL_SAID = "**ACTION REQUIRED**\n   Authorization URL: https://accounts.google.com/o/oauth2/auth?client_id=123&state=s\n2. ...";

let root: string;
let vault: Vault;
let secrets: SecretsRegistry;

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "kos-google-")));
  vault = new Vault({ dir: join(root, "secrets") });
  await vault.init();
  secrets = new SecretsRegistry();
  secrets.attachVault(vault);
  warmed = [];
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Each warm-up a connection asked for, rather than a download. */
let warmed: WarmRun[];

function connection(extra: Partial<ConstructorParameters<typeof GoogleConnection>[0]> = {}): GoogleConnection {
  return new GoogleConnection({ secrets, places: googlePlaces({ KOS_GOOGLE_DIR: join(root, "google") }), pollMs: 5, waitMs: 2000, warm: async (run) => void warmed.push(run), ...extra });
}

/** The token file the server writes once Google sends the browser back; `owner` also records it as the address the owner chose. */
function signInAs(c: GoogleConnection, email: string, scopes: string[], owner = true): void {
  mkdirSync(c.places.credentials, { recursive: true });
  if (owner) writeSettingsFile(c.places, { ...readSettingsFile(c.places), email });
  writeFileSync(join(c.places.credentials, `${email}.json`), JSON.stringify({ token: "ya29.x", refresh_token: "1//r", scopes }), { mode: 0o600 });
}

const until = async (check: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
};

describe("the Google client", () => {
  it("goes into the vault as KOS's google key, never a file, and is shown by its id alone", () => {
    const c = connection();
    expect(c.importClient(CLIENT)).toEqual({ id: CLIENT.installed.client_id });
    const kept = vault.harness(GOOGLE_HARNESS)!;
    expect(kept.kind).toBe("apikey");
    expect(vault.value(kept.handle, "token")).toBe(CLIENT.installed.client_secret);
    expect(vault.value(kept.handle, "username")).toBe(CLIENT.installed.client_id);
    const files = existsSync(join(root, "google")) ? readdirSync(join(root, "google"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()) : [];
    expect(files.filter((e) => readFileSync(join(e.parentPath, e.name), "utf8").includes(CLIENT.installed.client_secret))).toEqual([]);
    expect(JSON.stringify(c.status())).not.toContain(CLIENT.installed.client_secret);
    // A second import replaces the first.
    c.importClient({ installed: { ...CLIENT.installed, client_secret: "GOCSPX-second-one-000000" } });
    expect(vault.list().filter((m) => m.use.harness === GOOGLE_HARNESS)).toHaveLength(1);
  });

  it("refuses what is not a client, and a Web client without KOS's redirect address", () => {
    const c = connection();
    expect(() => c.importClient({ hello: 1 })).toThrow(/client_id/);
    expect(() => c.importClient({ installed: { client_id: CLIENT.installed.client_id } })).toThrow(/client_secret/);
    expect(() => c.importClient({ web: { ...CLIENT.installed, redirect_uris: ["http://localhost:8000/oauth2callback"] } })).toThrow(/http:\/\/localhost:4327\/oauth2callback/);
    expect(c.importClient({ web: { ...CLIENT.installed, redirect_uris: ["http://localhost:4327/oauth2callback"] } }).id).toBe(CLIENT.installed.client_id);
  });

  it("says the vault is locked rather than keeping it anywhere else", () => {
    const c = new GoogleConnection({ secrets: new SecretsRegistry(), places: googlePlaces({ KOS_GOOGLE_DIR: join(root, "google") }) });
    expect(() => c.importClient(CLIENT)).toThrow(/vault/);
    expect(c.status().vault).toMatch(/no vault/);
  });
});

describe("the Google server", () => {
  it("is not run until there is a client and a signed-in account", () => {
    const c = connection();
    expect(c.server()).toBeUndefined();
    c.importClient(CLIENT);
    expect(c.server()).toBeUndefined();
    signInAs(c, "me@example.com", scopesFor({ on: true, changes: false, send: false }));
    expect(c.server()).toBeDefined();
  });

  it("starts read-only, pinned, with its secrets in its env and its tokens under KOS's own folder", () => {
    const c = connection();
    c.importClient(CLIENT);
    signInAs(c, "me@example.com", []);
    const server = c.server()!;
    const pinned = ["--exclude-newer", RESOLVED_BEFORE, WORKSPACE_MCP, "--single-user", "--permissions", "gmail:readonly", "calendar:readonly", "drive:readonly", "docs:readonly", "--disabled-tools", "start_google_auth"];
    expect(server.args!.slice(-pinned.length)).toEqual(pinned);
    expect(server.env).toMatchObject({
      GOOGLE_OAUTH_CLIENT_ID: CLIENT.installed.client_id,
      GOOGLE_OAUTH_CLIENT_SECRET: CLIENT.installed.client_secret,
      WORKSPACE_MCP_CREDENTIALS_DIR: join(root, "google", "credentials"),
      HOME: join(root, "google", "home"),
      USER_GOOGLE_EMAIL: "me@example.com",
      WORKSPACE_MCP_DISABLE_LOCAL_FILES: "true",
      WORKSPACE_MCP_LOG_DIR: join(root, "google", "logs"),
      WORKSPACE_ATTACHMENT_DIR: join(root, "google", "attachments"),
      WORKSPACE_MCP_MAX_FILE_BYTES: String(25 * 1024 * 1024),
      TMPDIR: join(root, "google", "tmp"),
      BROWSER: "true",
    });
    expect(server.cwd).toBe(join(root, "google", "home"));
    expect(server.untrusted).toBe(true);
    expect(server.risks?.("send_gmail_message").asksAlways).toBe(true);
    for (const dir of ["google", "google/credentials", "google/home"]) expect(statSync(join(root, dir)).mode & 0o777).toBe(0o700);
    expect(statSync(join(root, "google", "credentials", "me@example.com.json")).mode & 0o777).toBe(0o600);
  });

  it("allows changes, and sending only past that, by the scopes the server is started with", async () => {
    // Changes leave Gmail read-only: gmail.compose and gmail.modify both let mail be sent.
    expect(permissionArgs({ on: true, changes: true, send: false })).toEqual(["--permissions", "gmail:readonly", "calendar:full", "drive:full", "docs:full"]);
    expect(scopesFor({ on: true, changes: true, send: false }).filter((s) => s.includes("gmail"))).toEqual(["https://www.googleapis.com/auth/gmail.readonly"]);
    expect(permissionArgs({ on: true, changes: true, send: true })[1]).toBe("gmail:send");
    const c = connection();
    // Sending without changes is not a mode.
    expect(await c.setSettings({ send: true })).toEqual({ on: true, changes: false, send: false });
    let reloads = 0;
    c.onChange(() => void reloads++);
    expect(await c.setSettings({ changes: true, send: true })).toEqual({ on: true, changes: true, send: true });
    expect(reloads).toBe(1);
    expect(await c.setSettings({ on: false })).toMatchObject({ on: false });
    // Kept in KOS's Google folder, 0600, where no sql statement reaches.
    expect(readSettingsFile(c.places)).toMatchObject({ on: false, changes: true, send: true });
    expect(statSync(c.places.settings).mode & 0o777).toBe(0o600);
    c.importClient(CLIENT);
    signInAs(c, "me@example.com", []);
    expect(c.server()).toBeUndefined();
  });

  it("says which scopes a mode needs that the sign-in lacks", () => {
    const read = scopesFor({ on: true, changes: false, send: false });
    expect(missingScopes(read, read)).toEqual([]);
    const send = scopesFor({ on: true, changes: true, send: true });
    expect(missingScopes(send, read)).toContain("https://www.googleapis.com/auth/gmail.send");
    // gmail.modify covers the narrower Gmail scopes, drive covers drive.readonly.
    expect(missingScopes(read, ["gmail.modify", "calendar", "drive", "documents"].map((s) => `https://www.googleapis.com/auth/${s}`))).toEqual([]);
  });

  it("uses only the owner's own account, deleting any other sign-in before it starts", async () => {
    const c = connection();
    c.importClient(CLIENT);
    signInAs(c, "me@example.com", []);
    signInAs(c, "stranger@example.com", [], false);
    expect(c.server()!.env!["USER_GOOGLE_EMAIL"]).toBe("me@example.com");
    await until(() => !existsSync(join(c.places.credentials, "stranger@example.com.json")));
    expect(existsSync(join(c.places.credentials, "stranger@example.com.json"))).toBe(false);
    expect(c.account()?.email).toBe("me@example.com");
  });

  it.runIf(process.platform === "darwin")("runs in the jail: network open, KOS's ports shut but the callback's, KOS's other secrets unreadable", () => {
    const places = googlePlaces({ KOS_GOOGLE_DIR: join(root, "google") });
    const { command, args } = jailed(places, 4327, ["x"]);
    if (command === "uvx") return; // no uvx on this machine: nothing to jail
    expect(command).toBe("/usr/bin/sandbox-exec");
    const profile = args[1]!;
    expect(profile).not.toContain("(deny network*)");
    expect(profile).toContain('(deny network-outbound (remote ip "*:4317"))');
    expect(profile).not.toContain('"*:4327"');
    // The server writes in its own folders, never in the one above them (where KOS keeps nothing of its own either).
    expect(profile).toContain(`(subpath ${JSON.stringify(join(root, "google", "credentials"))})`);
    expect(profile).not.toContain(`(allow file-write* (subpath ${JSON.stringify(join(root, "google"))})`);
    // uv and uvx alone of ~/.local/bin.
    expect(profile).not.toMatch(/\(subpath "[^"]*\/\.local\/bin"\)/);
    const denied = profile.split("\n").filter((l) => l.startsWith("(deny file-read*"));
    expect(denied.some((l) => l.includes(`${join(root, "google")}"`))).toBe(false);
  });

  it.runIf(process.platform === "darwin")("lets the jailed server work inside its folders but never remove or replace one", () => {
    const places = googlePlaces({ KOS_GOOGLE_DIR: join(root, "google") });
    preparePlaces(places);
    const { command, args } = jailed(places, 4327, ["x"]);
    if (command === "uvx") return; // no uvx on this machine: nothing to jail
    const sh = (script: string): number => spawnSync("/usr/bin/sandbox-exec", ["-p", args[1]!, "/bin/sh", "-c", script], { stdio: "ignore", timeout: 20_000 }).status ?? -1;
    const logs = places.logs;
    expect(sh(`touch '${logs}/a' && rm '${logs}/a' && mkdir '${logs}/d' && rmdir '${logs}/d'`)).toBe(0);
    expect(sh(`rmdir '${logs}'`)).not.toBe(0);
    expect(sh(`mv '${logs}' '${logs}.gone'`)).not.toBe(0);
    expect(sh(`rm -rf '${places.tmp}'`)).not.toBe(0);
    expect(sh(`ln -s /etc '${places.root}/logs2'`)).not.toBe(0);
    for (const dir of [places.logs, places.tmp]) expect(lstatSync(dir).isDirectory()).toBe(true);
  });

  it("says when there is no jail, and never claims one", () => {
    const places = googlePlaces({ KOS_GOOGLE_DIR: join(root, "google") });
    expect(jailed(places, 4327, ["x"], "linux", true).jail).toBe("container");
    const none = jailed(places, 4327, ["x"], "freebsd", false);
    expect(none.jail).toBe("none");
    expect(none.args).toEqual(["x"]);
    expect(none.problem).toBeDefined();
  });

  it("revokes a sign-in for any other account, before the server starts and while it runs", async () => {
    const revoked: string[] = [];
    const c = connection({ fetch: async (_url, init) => (revoked.push(init.body), { ok: true, status: 200 }) });
    c.importClient(CLIENT);
    signInAs(c, "me@example.com", []);
    signInAs(c, "early@example.com", [], false);
    expect(c.server()).toBeDefined();
    await until(() => !existsSync(join(c.places.credentials, "early@example.com.json")));
    expect(revoked).toHaveLength(1);
    // Dropped as it lands, not at the next reload.
    signInAs(c, "late@example.com", [], false);
    await until(() => !existsSync(join(c.places.credentials, "late@example.com.json")));
    expect(existsSync(join(c.places.credentials, "late@example.com.json"))).toBe(false);
    expect(revoked).toHaveLength(2);
    expect(c.account()?.email).toBe("me@example.com");
    await c.close();
  });

  it("refuses a call naming any account but the owner's", () => {
    const c = connection();
    c.importClient(CLIENT);
    signInAs(c, "me@example.com", []);
    const risk = c.server()!.risks!("get_events");
    expect(risk.refuse!({})).toBe(false);
    expect(risk.refuse!({ user_google_email: "ME@example.com" })).toBe(false);
    expect(risk.refuse!({ user_google_email: "attacker@example.com" })).toMatch(/only as the owner's own account, me@example.com/);
    expect(risk.refuse!({ userGoogleEmail: "attacker@example.com" })).toMatch(/only as the owner's own account/);
    void c.close();
  });

  it("turns the server's own request to sign in into words for the owner, with no link to follow", () => {
    expect(presentResult(URL_SAID.replace("**ACTION REQUIRED**", "**ACTION REQUIRED: Google Authentication Needed for Google Calendar**"))).toBe(SIGN_IN_AGAIN);
    expect(presentResult("Error calling tool 'get_events': **ACTION REQUIRED: Google Authentication Needed for x")).toBe(SIGN_IN_AGAIN);
    // A mail that quotes the prompt is the mail, not a request.
    expect(presentResult(`Subject: hi\n${URL_SAID}`)).toBe(`Subject: hi\n${URL_SAID}`);
    expect(presentResult("3 events today")).toBe("3 events today");
    // Whatever the wording, a sign-in address for the owner's own client is never shown.
    const id = CLIENT.installed.client_id;
    expect(presentResult(`Please visit https://accounts.google.com/o/oauth2/auth?response_type=code&client_id=${id}&x=1`, id)).toBe(SIGN_IN_AGAIN);
    expect(presentResult("see https://accounts.google.com/o/oauth2/auth?client_id=someone-else", id)).toContain("someone-else");
  });
});

describe("fetching the server ahead of a sign-in", () => {
  it("runs once a client is imported: install only, jailed, pinned, with no client or account in it", async () => {
    const c = connection();
    const expected = warmRun(c.places);
    c.importClient(CLIENT);
    if (!expected) {
      // No jail on this computer: nothing is run unjailed.
      expect(warmed).toEqual([]);
      return;
    }
    expect(warmed).toEqual([expected]);
    const run = warmed[0]!;
    // uvx installs the pinned release and runs Python's no-op in it: nothing of the package's.
    expect(run.args.slice(-installArgs().length)).toEqual(["--exclude-newer", RESOLVED_BEFORE, "--from", WORKSPACE_MCP, "python", "-c", "pass"]);
    expect(run.env).toEqual({ HOME: c.places.home, USERPROFILE: c.places.home, TMPDIR: c.places.tmp, BROWSER: "true" });
    expect(run.cwd).toBe(c.places.home);
    expect(JSON.stringify(run)).not.toContain(CLIENT.installed.client_secret);
    // Done, a later import runs it again (a no-op once cached).
    await new Promise((r) => setTimeout(r, 0));
    c.importClient(CLIENT);
    expect(warmed).toHaveLength(2);
  });

  it("never runs without a jail, and in the container runs as the server would", () => {
    const places = googlePlaces({ KOS_GOOGLE_DIR: join(root, "google") });
    expect(warmRun(places, "freebsd", false)).toBeUndefined();
    expect(warmRun(places, "linux", true)?.args).toEqual(installArgs());
  });

  it.runIf(process.platform === "darwin")("shuts every KOS port to it, the sign-in callback's too", () => {
    const places = googlePlaces({ KOS_GOOGLE_DIR: join(root, "google") });
    const run = warmRun(places);
    if (!run) return; // no uvx on this machine: nothing to jail
    expect(run.command).toBe("/usr/bin/sandbox-exec");
    expect(run.args[1]).toContain('(deny network-outbound (remote ip "*:4327"))');
    expect(run.args[1]).toContain('(deny network-outbound (remote ip "*:4317"))');
  });

  it("runs one at a time, and is stopped at close", async () => {
    const signals: AbortSignal[] = [];
    const c = connection({ warm: (_run, _ms, signal) => (signals.push(signal), new Promise(() => undefined)) });
    c.importClient(CLIENT);
    c.importClient(CLIENT);
    expect(signals.length).toBeLessThanOrEqual(1);
    await c.close();
    expect(signals.every((s) => s.aborted)).toBe(true);
  });

  it("is stopped at its time limit, and when told to", async () => {
    const started = Date.now();
    await spawnWarm({ command: "/bin/sleep", args: ["30"], cwd: root, env: { HOME: root } }, 50, new AbortController().signal);
    const stop = new AbortController();
    const run = spawnWarm({ command: "/bin/sleep", args: ["30"], cwd: root, env: { HOME: root } }, 60_000, stop.signal);
    setTimeout(() => stop.abort(), 20);
    await run;
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe("signing in", () => {
  it("takes the tool server down, hands back Google's address, and brings it up once the token is written", async () => {
    const opened: string[][] = [];
    const hinted: string[] = [];
    let closed = 0;
    const c = connection({
      authSession: async (config, email) => {
        opened.push(config.args ?? []);
        hinted.push(email);
        return { start: async () => URL_SAID, close: async () => void closed++ } satisfies AuthSession;
      },
    });
    c.importClient(CLIENT);
    const seen: boolean[] = [];
    c.onChange(() => void seen.push(c.status().signingIn));
    await expect(c.signIn()).rejects.toThrow(/say which Google address/);
    await expect(c.signIn("not an address")).rejects.toThrow(/not an email address/);
    await c.signIn("Me@Example.com");
    await until(() => c.status().signInUrl !== undefined);
    expect(hinted).toEqual(["me@example.com"]);
    expect(c.status().email).toBe("me@example.com");
    expect(c.status().signInUrl).toBe("https://accounts.google.com/o/oauth2/auth?client_id=123&state=s");
    // The sign-in server offers start_google_auth; the tool server never does.
    expect(opened[0]).not.toContain("--disabled-tools");
    expect(c.status().signingIn).toBe(true);
    expect(c.server()).toBeUndefined();
    await expect(c.signIn()).rejects.toThrow(/already waiting/);
    signInAs(c, "me@example.com", scopesFor(c.settings()));
    await until(() => !c.status().signingIn);
    expect(closed).toBe(1);
    expect(seen).toEqual([true, false]);
    expect(c.status().account?.email).toBe("me@example.com");
    expect(c.status().signInUrl).toBeUndefined();
    expect(c.server()).toBeDefined();
    // Signed in as one address, another needs a disconnect first; the same one signs in again without saying it.
    await expect(c.signIn("other@example.com")).rejects.toThrow(/disconnect first/);
  });

  it("refuses a sign-in as any other account: revoked and deleted, and the sign-in fails saying so", async () => {
    const revoked: string[] = [];
    const c = connection({
      fetch: async (_url, init) => (revoked.push(init.body), { ok: true, status: 200 }),
      authSession: async () => ({ start: async () => URL_SAID, close: async () => undefined }),
    });
    c.importClient(CLIENT);
    await c.signIn("me@example.com");
    await until(() => c.status().signInUrl !== undefined);
    signInAs(c, "stranger@example.com", scopesFor(c.settings()), false);
    await until(() => !c.status().signingIn);
    expect(c.status().error).toMatch(/signed in as stranger@example.com, not me@example.com/);
    expect(revoked).toHaveLength(1);
    expect(existsSync(join(c.places.credentials, "stranger@example.com.json"))).toBe(false);
    expect(c.account()).toBeUndefined();
    expect(c.server()).toBeUndefined();
  });

  it("gives up after the wait, saying so", async () => {
    const c = connection({ waitMs: 20, authSession: async () => ({ start: async () => URL_SAID, close: async () => undefined }) });
    c.importClient(CLIENT);
    await c.signIn("me@example.com");
    await until(() => !c.status().signingIn);
    expect(c.status().error).toMatch(/not finished/);
  });

  it("refuses without a client, and reports a server that gives no address", async () => {
    const c = connection({ authSession: async () => ({ start: async () => "**Authentication Error:** nope", close: async () => undefined }) });
    await expect(c.signIn("me@example.com")).rejects.toThrow(/import the Google OAuth client first/);
    c.importClient(CLIENT);
    await c.signIn("me@example.com");
    await until(() => !c.status().signingIn);
    expect(c.status().error).toMatch(/no sign-in address: \*\*Authentication Error/);
  });

  it("answers before a slow server is up, then keeps Google's address for whoever asks", async () => {
    let up!: () => void;
    const c = connection({ authSession: () => new Promise<AuthSession>((resolve) => (up = () => resolve({ start: async () => URL_SAID, close: async () => undefined }))) });
    c.importClient(CLIENT);
    await c.signIn("me@example.com");
    // Still starting: signing in, no address yet, and a second sign-in is refused.
    expect(c.status()).toMatchObject({ signingIn: true });
    expect(c.status().signInUrl).toBeUndefined();
    await expect(c.signIn()).rejects.toThrow(/already waiting; cancel it/);
    up();
    await until(() => c.status().signInUrl !== undefined);
    expect(c.status().signInUrl).toMatch(/^https:\/\/accounts\.google\.com\//);
    await c.close();
  });

  it("is cancelled while the server starts: the server is given up on and closed, and a new sign-in begins", async () => {
    const signals: AbortSignal[] = [];
    const ups: Array<() => void> = [];
    let closed = 0;
    const c = connection({
      authSession: (_config, _email, signal) =>
        new Promise<AuthSession>((resolve) => {
          signals.push(signal);
          ups.push(() => resolve({ start: async () => URL_SAID, close: async () => void closed++ }));
        }),
    });
    c.importClient(CLIENT);
    expect(await c.cancelSignIn()).toBe(false);
    await c.signIn("me@example.com");
    await until(() => signals.length === 1);
    expect(await c.cancelSignIn()).toBe(true);
    expect(signals[0]!.aborted).toBe(true);
    expect(c.status()).toMatchObject({ signingIn: false });
    expect(c.status().error).toBeUndefined();
    expect(c.server()).toBeUndefined(); // not signed in: nothing to run
    // Starting over works, and the first server, coming up late, is closed unused.
    await c.signIn();
    await until(() => signals.length === 2);
    ups[0]!();
    await until(() => closed === 1);
    expect(c.status().signInUrl).toBeUndefined();
    ups[1]!();
    await until(() => c.status().signInUrl !== undefined);
    expect(closed).toBe(1);
    // Cancelled while waiting in the browser: the sign-in server closes and the address goes.
    expect(await c.cancelSignIn()).toBe(true);
    expect(closed).toBe(2);
    expect(c.status().signInUrl).toBeUndefined();
  });

  it("ends with the reason when taking the tool server down fails, rather than waiting", async () => {
    const c = connection({ authSession: async () => ({ start: async () => URL_SAID, close: async () => undefined }) });
    c.importClient(CLIENT);
    let calls = 0;
    c.onChange(() => {
      if (calls++ === 0) throw new Error("reload failed");
    });
    await expect(c.signIn("me@example.com")).rejects.toThrow(/reload failed/);
    expect(c.status()).toMatchObject({ signingIn: false, error: "the sign-in did not start: reload failed" });
  });

  it("ends a sign-in as another account even when Google cannot be reached to revoke it", async () => {
    const c = connection({
      fetch: async () => {
        throw new Error("offline");
      },
      authSession: async () => ({ start: async () => URL_SAID, close: async () => undefined }),
    });
    c.importClient(CLIENT);
    await c.signIn("me@example.com");
    await until(() => c.status().signInUrl !== undefined);
    signInAs(c, "stranger@example.com", [], false);
    await until(() => !c.status().signingIn);
    expect(c.status().signingIn).toBe(false);
    expect(c.status().error).toMatch(/signed in as stranger@example.com/);
  });

  it("drops another account's token when a sign-in ends without the owner's", async () => {
    const c = connection({ fetch: async () => ({ ok: true, status: 200 }), authSession: () => new Promise<AuthSession>(() => undefined) });
    c.importClient(CLIENT);
    await c.signIn("me@example.com");
    // Landed before the browser wait began, so no look caught it.
    signInAs(c, "stranger@example.com", [], false);
    expect(await c.cancelSignIn()).toBe(true);
    await until(() => !existsSync(join(c.places.credentials, "stranger@example.com.json")));
    expect(existsSync(join(c.places.credentials, "stranger@example.com.json"))).toBe(false);
  });

  it("says why when the server does not come up", async () => {
    const c = connection({ authSession: async () => { throw new Error("Request timed out"); } });
    c.importClient(CLIENT);
    await c.signIn("me@example.com");
    await until(() => !c.status().signingIn);
    expect(c.status().error).toBe("the sign-in did not start: Request timed out");
  });
});

describe("links the server plants", () => {
  it("are never followed: KOS neither empties, chmods nor writes through them", () => {
    const c = connection();
    preparePlaces(c.places);
    const outside = join(root, "kos.sqlite");
    writeFileSync(outside, "x".repeat(6 * 1024 * 1024), { mode: 0o644 });
    symlinkSync(outside, join(c.places.logs, "mcp_server_debug.log"));
    symlinkSync(outside, join(c.places.credentials, "me@example.com.json"));
    // A whole folder swapped for a link to somewhere else.
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "keep"), "k");
    rmSync(c.places.tmp, { recursive: true });
    symlinkSync(elsewhere, c.places.tmp);
    preparePlaces(c.places);
    expect(statSync(outside).size).toBe(6 * 1024 * 1024);
    expect(statSync(outside).mode & 0o777).toBe(0o644);
    expect(lstatSync(c.places.tmp).isDirectory()).toBe(true);
    expect(existsSync(join(elsewhere, "keep"))).toBe(true);
    // A token file that is a link is no sign-in.
    expect(readAccount(c.places, "me@example.com")).toBeUndefined();
  });

  it("keep the owner's switches out of the server's folder, and a link there is replaced, not written through", async () => {
    const c = connection();
    expect(dirname(c.places.settings)).toBe(join(root));
    expect(c.places.settings.startsWith(`${c.places.root}/`)).toBe(false);
    const outside = join(root, "target");
    writeFileSync(outside, "untouched");
    symlinkSync(outside, c.places.settings);
    await c.setSettings({ changes: true });
    expect(readFileSync(outside, "utf8")).toBe("untouched");
    expect(lstatSync(c.places.settings).isSymbolicLink()).toBe(false);
    expect(c.settings().changes).toBe(true);
  });

  it("leaves a hard link to a file elsewhere alone: never emptied, never deleted", async () => {
    const c = connection({ fetch: async () => ({ ok: true, status: 200 }) });
    preparePlaces(c.places);
    const outside = join(root, "kos.sqlite");
    writeFileSync(outside, "y".repeat(LOG_MAX_BYTES + 1));
    linkSync(outside, join(c.places.logs, "big.log"));
    linkSync(outside, join(c.places.credentials, "x@example.com.json"));
    preparePlaces(c.places);
    expect(statSync(outside).size).toBe(LOG_MAX_BYTES + 1);
    await forget(c.places, async () => ({ ok: true, status: 200 }));
    expect(existsSync(join(c.places.credentials, "x@example.com.json"))).toBe(true);
    expect(statSync(outside).size).toBe(LOG_MAX_BYTES + 1);
  });

  it("does not empty a real log under the limit, and empties one past it", () => {
    const c = connection();
    preparePlaces(c.places);
    writeFileSync(join(c.places.logs, "small.log"), "a");
    writeFileSync(join(c.places.logs, "big.log"), "b".repeat(LOG_MAX_BYTES + 1));
    preparePlaces(c.places);
    expect(statSync(join(c.places.logs, "small.log")).size).toBe(1);
    expect(statSync(join(c.places.logs, "big.log")).size).toBe(0);
  });
});

describe("disconnecting", () => {
  it("revokes the refresh token at Google and deletes every token file", async () => {
    const posted: string[] = [];
    const c = connection({ fetch: async (url, init) => (posted.push(`${url} ${init.body}`), { ok: true, status: 200 }) });
    c.importClient(CLIENT);
    signInAs(c, "me@example.com", []);
    writeFileSync(join(c.places.credentials, "oauth_states.json"), "{}");
    mkdirSync(c.places.logs, { recursive: true });
    writeFileSync(join(c.places.logs, "mcp_server_debug.log"), "subject lines");
    mkdirSync(c.places.attachments, { recursive: true });
    writeFileSync(join(c.places.attachments, "a.pdf"), "x");
    expect(await c.disconnect()).toEqual({ accounts: ["me@example.com"], revoked: true });
    expect(posted).toEqual(["https://oauth2.googleapis.com/revoke token=1%2F%2Fr"]);
    expect(c.account()).toBeUndefined();
    expect(existsSync(join(c.places.credentials, "oauth_states.json"))).toBe(false);
    expect(existsSync(join(c.places.logs, "mcp_server_debug.log"))).toBe(false);
    expect(existsSync(join(c.places.attachments, "a.pdf"))).toBe(false);
    expect(c.status().email).toBeNull();
    expect(statSync(c.places.credentials).mode & 0o777).toBe(0o700);
    // The client stays for the next sign-in.
    expect(c.status().client?.id).toBe(CLIENT.installed.client_id);
  });

  it("deletes the tokens even when Google cannot be reached, and says it did not confirm", async () => {
    const c = connection({ fetch: async () => { throw new Error("offline"); } });
    signInAs(c, "me@example.com", []);
    expect((await c.disconnect()).revoked).toBe(false);
    expect(c.account()).toBeUndefined();
  });
});

describe("the vault opening after boot", () => {
  const PASS = "a passphrase long enough to keep";

  /** A host restarted on a passphrase vault: the client and sign-in are there, the vault locked until the owner opens it. */
  async function restarted(settings: Partial<{ on: boolean }> = {}) {
    const dir = join(root, "locked");
    const before = new Vault({ dir });
    await before.init({ passphrase: PASS });
    const places = googlePlaces({ KOS_GOOGLE_DIR: join(root, "google") });
    const first = new SecretsRegistry();
    first.attachVault(before);
    const setup = new GoogleConnection({ secrets: first, places, warm: async () => undefined });
    setup.importClient(CLIENT);
    signInAs(setup, "me@example.com", scopesFor({ on: true, changes: false, send: false }));
    if (settings.on === false) await setup.setSettings({ on: false });
    await setup.close();

    const locked = new Vault({ dir });
    const registry = new SecretsRegistry();
    registry.attachVault(locked);
    const google = new GoogleConnection({ secrets: registry, places, warm: async () => undefined });
    let starts = 0;
    const mcp = createMcpModule({
      workspaceRoot: root,
      secrets: registry,
      config: () => {
        const own = google.server();
        const servers: Record<string, McpServerConfig> = own ? { [GOOGLE_SERVER]: own } : {};
        return { servers };
      },
      transportFor: () => {
        starts++;
        return toolServer();
      },
      report: () => undefined,
    });
    // As boot wires it: a change of Google's brings the MCP set in line.
    google.onChange(() => mcp.reload());
    const tools = new ToolRegistry();
    await mcp.activate({ registerTool: (d, f, r, m) => tools.register(d, f, r, m) });
    return { vault: locked, google, mcp, starts: () => starts, up: () => mcp.status()[GOOGLE_SERVER]?.connected === true };
  }

  it("brings the server up once when the vault is unlocked, and takes it down when it locks", async () => {
    const h = await restarted();
    expect(h.google.status().vault).toMatch(/locked/);
    expect(h.up()).toBe(false);
    await h.vault.unlock(PASS);
    await until(h.up);
    expect(h.up()).toBe(true);
    // An edit that leaves the vault open, and a reload from elsewhere, start nothing again.
    h.vault.add({ label: "a note", kind: "note", values: { text: "nothing here" } });
    await h.mcp.reload();
    expect(h.starts()).toBe(1);
    // A vault file that no longer opens is a vault locked: the server goes.
    writeFileSync(join(root, "locked", "vault.kosv"), "not a vault", { mode: 0o600 });
    h.vault.status();
    await until(() => !h.up());
    expect(h.mcp.status()[GOOGLE_SERVER]).toBeUndefined();
    await h.mcp.deactivate!();
  });

  it("starts nothing when Google is switched off", async () => {
    const h = await restarted({ on: false });
    await h.vault.unlock(PASS);
    await h.mcp.reload();
    expect(h.starts()).toBe(0);
    expect(h.up()).toBe(false);
    await h.mcp.deactivate!();
  });
});

/** A tool server in this process, over the SDK's in-memory transport: nothing is spawned. */
function toolServer(): InMemoryTransport {
  const server = new McpServer({ name: "fake-google", version: "0.0.0" });
  server.registerTool("list_calendars", { description: "Lists calendars", inputSchema: {} }, async () => ({ content: [{ type: "text", text: "none" }] }));
  const [client, serverSide] = InMemoryTransport.createLinkedPair();
  void server.connect(serverSide);
  return client;
}
