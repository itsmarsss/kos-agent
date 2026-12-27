import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Inference } from "../agent/loop.js";
import { placesAt } from "../google/account.js";
import { createGoogleProvider, GOOGLE_READ_SCOPES, WORKSPACE_MCP } from "../google/connection.js";
import { Kernel } from "../kernel/kernel.js";
import { handleApiRequest } from "../kernel/server.js";
import { readyJail } from "../sandbox/jail.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Vault } from "../secrets/vault.js";
import { createMicrosoftProvider } from "./microsoft.js";
import { accountPlaces } from "./registry.js";
import type { ConnectionsView } from "./routes.js";
import type { AccountView } from "./types.js";

const stub = { generate: async () => ({ content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 } }) } as unknown as Inference;
// What holds a server in the container is known before one starts, as at boot.
await readyJail({ contained: true });
const MS_CLIENT = "11111111-2222-3333-4444-555555555555";
const SECRET = "GOCSPX-not-a-real-secret-0000";

/** Every temp root these tests make: each is gone when the file's last test ends. */
const roots: string[] = [];
const tempRoot = (prefix: string): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(root);
  return root;
};

/** Stop the kernel and everything it started for the accounts (sign-ins, installs), wait for it, then remove the root. */
async function teardown(kernel: Kernel, root: string): Promise<void> {
  kernel.close();
  await kernel.connections.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

afterAll(() => {
  expect(roots.filter((root) => existsSync(root))).toEqual([]);
});

describe("the connections routes", () => {
  let root: string;
  let kernel: Kernel;

  beforeEach(async () => {
    root = tempRoot("kos-connections-api-");
    const vault = new Vault({ dir: join(root, "secrets") });
    await vault.init();
    const secrets = new SecretsRegistry();
    secrets.attachVault(vault);
    kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets, inference: stub, chrome: { port: 1, exists: () => false }, connections: { dir: join(root, "connections"), install: async () => undefined } });
  });

  afterEach(() => teardown(kernel, root));

  const call = (method: string, path: string, body?: Record<string, unknown>) => handleApiRequest(kernel, { method, path, url: path, ...(body ? { body } : {}) });

  it("lists nothing, then keeps each app registration in the vault and shows it by its public id alone", async () => {
    const empty = (await call("GET", "/api/connections")).body as ConnectionsView;
    expect(empty).toMatchObject({ accounts: [], primary: null, redirectUris: { google: "http://localhost:4327/oauth2callback", microsoft: "https://login.microsoftonline.com/common/oauth2/nativeclient" } });
    expect(empty.clients.microsoft).toMatchObject({ problem: expect.any(String) });
    expect((await call("POST", "/api/connections/clients/microsoft", { clientId: "not a guid" })).status).toBe(400);
    expect((await call("POST", "/api/connections/clients/microsoft", { clientId: MS_CLIENT.toUpperCase() })).body).toMatchObject({ clients: { microsoft: { id: MS_CLIENT } } });
    expect((await call("POST", "/api/connections/clients/google", { json: "{nope" })).status).toBe(400);
    const google = await call("POST", "/api/connections/clients/google", { json: JSON.stringify({ installed: { client_id: "123-abc.apps.googleusercontent.com", client_secret: SECRET } }) });
    expect(google.body).toMatchObject({ clients: { google: { id: "123-abc.apps.googleusercontent.com" } } });
    expect(JSON.stringify((await call("GET", "/api/connections")).body)).not.toContain(SECRET);
    expect((await call("POST", "/api/connections/clients/yahoo", {})).status).toBe(404);
  });

  it("adds an account and starts its sign-in, refuses what it cannot add, and changes, cancels and removes it", async () => {
    expect((await call("POST", "/api/connections/accounts", { provider: "microsoft", kind: "work" })).body).toMatchObject({ error: expect.stringMatching(/app registration first/) });
    await call("POST", "/api/connections/clients/microsoft", { clientId: MS_CLIENT });
    expect((await call("POST", "/api/connections/accounts", { provider: "microsoft" })).body).toMatchObject({ error: expect.stringMatching(/personal or work or school/) });
    expect((await call("POST", "/api/connections/accounts", { provider: "aol" })).status).toBe(400);
    const added = await call("POST", "/api/connections/accounts", { provider: "microsoft", kind: "work", label: "School", color: "green" });
    const account = (added.body as { account: AccountView }).account;
    expect(account).toMatchObject({ provider: "microsoft", label: "School", color: "green", status: "signing_in", kind: "work" });
    const path = `/api/connections/accounts/${account.id}`;
    expect((await call("POST", path, {})).status).toBe(400);
    expect((await call("POST", path, { label: "Uni", capabilities: { files: false } })).body).toMatchObject({ accounts: [{ label: "Uni", capabilities: { files: false } }] });
    expect((await call("POST", path, { color: "pink" })).status).toBe(400);
    // Nothing installs here, so the sign-in ends saying why, and there is nothing left to cancel.
    for (let i = 0; i < 200 && ((await call("GET", "/api/connections")).body as ConnectionsView).accounts[0]!.status === "signing_in"; i++) await new Promise((r) => setTimeout(r, 5));
    expect(((await call("GET", "/api/connections")).body as ConnectionsView).accounts[0]).toMatchObject({ status: "needs_reconnect", error: expect.stringMatching(/did not start: the Microsoft server did not install/) });
    expect((await call("POST", `${path}/signin/cancel`)).body).toMatchObject({ cancelled: false });
    expect((await call("POST", `${path}/primary`)).body).toMatchObject({ primary: account.id });
    const removed = await call("POST", `${path}/remove`);
    expect(removed.body).toMatchObject({ removed: { id: account.id, revoked: null }, accounts: [], primary: null });
    expect((await call("POST", `${path}/remove`)).status).toBe(404);
    expect((await call("POST", "/api/connections/accounts/acc_zz/remove")).status).toBe(404);
  });
});

describe("finishing a Google sign-in from its pasted return address", () => {
  const STATE = "0f1e2d3c4b5a69788796a5b4c3d2e1f0";
  const CODE = "4/0AeanS0ZexampleCodeThatIsLongEnough_abc-123";
  const TOKEN = "kos-test-token";
  const WRITE_KEY = "kos-test-write-key";
  let root: string;
  let kernel: Kernel;
  let server: Server;
  let port: number;
  /** What the stand-in for workspace-mcp's callback was sent, and the account it signs in. */
  let hits: string[];
  let account: string;
  /** How the stand-in answers a good callback: at once, after a wait, or refusing it though the token was written. */
  let mode: "ok" | "slow" | "landed-but-refused";

  beforeEach(async () => {
    root = tempRoot("kos-connections-return-");
    hits = [];
    mode = "ok";
    // As workspace-mcp's callback does: the state it issued is spent on the first callback naming it, and only then is the token written.
    let spent = false;
    server = createServer((req, res) => {
      hits.push(req.url ?? "");
      const params = new URL(req.url ?? "/", "http://localhost").searchParams;
      if (spent || params.get("state") !== STATE || params.get("code") !== CODE) {
        res.statusCode = 400;
        return void res.end("Authentication Error");
      }
      spent = true;
      const signIn = (): void => {
        const places = accountPlaces(join(root, "connections"), account);
        mkdirSync(places.credentials, { recursive: true });
        writeFileSync(join(places.credentials, "me%40gmail.com.json"), JSON.stringify({ token: "ya29.x", refresh_token: "1//r", scopes: GOOGLE_READ_SCOPES }), { mode: 0o600 });
      };
      // Slow: the code's exchange with Google takes a while, and the sign-in waits meanwhile.
      if (mode === "slow") {
        return void setTimeout(() => {
          signIn();
          res.end("Authentication Successful");
        }, 500);
      }
      signIn();
      if (mode === "landed-but-refused") {
        res.statusCode = 500;
        return void res.end("Authentication Error");
      }
      res.end("Authentication Successful");
    });
    port = await new Promise<number>((done) => server.listen(0, "127.0.0.1", () => done((server.address() as AddressInfo).port)));
    const vault = new Vault({ dir: join(root, "secrets") });
    await vault.init();
    const secrets = new SecretsRegistry();
    secrets.attachVault(vault);
    const google = createGoogleProvider({
      secrets,
      port,
      contained: true,
      authSession: async () => ({ start: async () => ({ url: `https://accounts.google.com/o/oauth2/auth?client_id=123&state=${STATE}` }), close: async () => undefined }),
    });
    kernel = await Kernel.boot({
      rootDir: join(root, "ws"),
      secrets,
      inference: stub,
      chrome: { port: 1, exists: () => false },
      connections: {
        dir: join(root, "connections"),
        pollMs: 5,
        // The sign-in alone is under test: a connected account's own server (uvx, a download) is never started here.
        providers: {
          google: {
            ...google,
            server: () => {
              throw new Error("no account server in this test");
            },
          },
          microsoft: createMicrosoftProvider({ secrets, contained: true }),
        },
        // As uv leaves it once the pinned server is installed in the account's folder.
        install: async (run) => {
          const version = WORKSPACE_MCP.split("==")[1]!;
          const env = join(placesAt(dirname(run.cwd)).home, ".cache", "uv", "archive-v0", "env");
          mkdirSync(join(env, "bin"), { recursive: true });
          writeFileSync(join(env, "bin", "workspace-mcp"), "");
          mkdirSync(join(env, "lib", "python3.12", "site-packages", `workspace_mcp-${version}.dist-info`), { recursive: true });
        },
      },
    });
  });

  afterEach(async () => {
    await new Promise<void>((done) => server.close(() => done()));
    await teardown(kernel, root);
  });

  const owner = { authorization: `Bearer ${TOKEN}`, "x-kos-write": WRITE_KEY, origin: "http://localhost:4317", host: "localhost:4317" };
  const call = (method: string, path: string, body?: Record<string, unknown>, headers: Record<string, string> = owner, token: string | null = TOKEN) =>
    handleApiRequest(kernel, { method, path, url: path, headers, ...(body ? { body } : {}) }, { ...(token ? { token } : {}), writeKey: WRITE_KEY });
  const returned = (query: string, at = port): string => `http://localhost:${at}/oauth2callback?${query}`;
  const GOOD = `state=${STATE}&code=${encodeURIComponent(CODE)}&scope=email%20openid&authuser=0&prompt=consent`;
  const accounts = async (): Promise<AccountView[]> => ((await call("GET", "/api/connections")).body as ConnectionsView).accounts;

  /** Add a Google account and wait for its Google page. */
  const signingIn = async (): Promise<string> => {
    await call("POST", "/api/connections/clients/google", { json: JSON.stringify({ installed: { client_id: "123-abc.apps.googleusercontent.com", client_secret: SECRET } }) });
    const added = await call("POST", "/api/connections/accounts", { provider: "google" });
    account = (added.body as { account: AccountView }).account.id;
    for (let i = 0; i < 400 && !(await accounts())[0]?.signInUrl; i++) await new Promise((r) => setTimeout(r, 5));
    expect((await accounts())[0]).toMatchObject({ status: "signing_in", signInUrl: expect.stringContaining(STATE) });
    return `/api/connections/accounts/${account}/signin/return`;
  };

  it("delivers a good one to the sign-in's server, which finishes the sign-in, and refuses it again once done", async () => {
    const path = await signingIn();
    const done = await call("POST", path, { url: returned(GOOD) });
    expect(done.status).toBe(200);
    expect(JSON.stringify(done.body)).not.toContain(CODE);
    expect(hits).toHaveLength(1);
    for (let i = 0; i < 400 && (await accounts())[0]!.status === "signing_in"; i++) await new Promise((r) => setTimeout(r, 5));
    expect((await accounts())[0]).toMatchObject({ status: "connected", address: "me@gmail.com" });
    // Replayed once the sign-in is over: nothing is waiting, and nothing reaches the server.
    const again = await call("POST", path, { url: returned(GOOD) });
    expect(again).toMatchObject({ status: 400, body: { error: expect.stringMatching(/no sign-in is waiting/) } });
    expect(hits).toHaveLength(1);
    // Audited, without the code.
    const audit = JSON.stringify(kernel.audit.recent(50));
    expect(audit).toContain("connections.signin");
    expect(audit).toContain("return address pasted and delivered");
    expect(audit).not.toContain(CODE);
    // The scrubber looks for it from now on.
    expect(kernel.secrets.scrub(`said ${CODE}`)).not.toContain(CODE);
  });

  it("refuses another sign-in's state, another host, another path or more parameters, without reaching the server or ending the sign-in", async () => {
    const path = await signingIn();
    for (const [url, why] of [
      [returned(GOOD.replace(STATE, "ffffffffffffffffffffffffffffffff")), /another sign-in/],
      [`http://evil.example:${port}/oauth2callback?${GOOD}`, /return address/],
      [returned(GOOD, port + 1), /return address/],
      [`http://localhost:${port}/attachments/x?${GOOD}`, /return address/],
      [returned(`${GOOD}&next=http://evil.example`), /does not send/],
    ] as const) {
      const refused = await call("POST", path, { url });
      expect(refused, url).toMatchObject({ status: 400, body: { error: expect.stringMatching(why) } });
      expect(JSON.stringify(refused.body)).not.toContain(CODE);
    }
    expect(hits).toHaveLength(0);
    expect((await accounts())[0]).toMatchObject({ status: "signing_in" });
    expect(JSON.stringify(kernel.audit.recent(50))).not.toContain(CODE);
  });

  it("is sent once per sign-in: a second paste is refused before it reaches the server", async () => {
    const path = await signingIn();
    // The server refuses this one (an expired code): its state is spent, so the sign-in ends.
    const wrong = await call("POST", path, { url: returned(GOOD.replace(encodeURIComponent(CODE), "4/0AeanS0ZanotherCodeLongEnough")) });
    expect(wrong).toMatchObject({ status: 400, body: { error: expect.stringMatching(/did not accept/) } });
    expect((await accounts())[0]).toMatchObject({ status: "needs_reconnect", error: expect.stringMatching(/did not accept/) });
    expect((await call("POST", path, { url: returned(GOOD) })).status).toBe(400);
    expect(hits).toHaveLength(1);
  });

  it("sends one of two pastes made at once, refusing the other as already sent", async () => {
    const path = await signingIn();
    mode = "slow";
    const [first, second] = await Promise.all([call("POST", path, { url: returned(GOOD) }), call("POST", path, { url: returned(GOOD) })]);
    expect(first.status).toBe(200);
    expect(second).toMatchObject({ status: 400, body: { error: expect.stringMatching(/already sent/) } });
    expect(hits).toHaveLength(1);
    for (let i = 0; i < 400 && (await accounts())[0]!.status === "signing_in"; i++) await new Promise((r) => setTimeout(r, 5));
    expect((await accounts())[0]).toMatchObject({ status: "connected", address: "me@gmail.com" });
  });

  it("settles a sign-in that landed though the server's answer was a refusal", async () => {
    const path = await signingIn();
    mode = "landed-but-refused";
    expect((await call("POST", path, { url: returned(GOOD) })).status).toBe(200);
    expect((await accounts())[0]).toMatchObject({ status: "connected", address: "me@gmail.com" });
  });

  it("is the owner's alone: refused without the token, without the write key, and from another site", async () => {
    const path = await signingIn();
    const { authorization: _t, ...noToken } = owner;
    const { "x-kos-write": _w, ...noKey } = owner;
    void _t;
    void _w;
    expect((await call("POST", path, { url: returned(GOOD) }, noToken)).status).toBe(401);
    expect((await call("POST", path, { url: returned(GOOD) }, { ...noKey, authorization: "Bearer wrong" })).status).toBe(401);
    // With no token set, a program on the machine without the page's write key is refused too.
    expect((await call("POST", path, { url: returned(GOOD) }, noKey, null)).status).toBe(403);
    expect((await call("POST", path, { url: returned(GOOD) }, { ...owner, origin: "https://evil.example", "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(hits).toHaveLength(0);
    expect((await accounts())[0]).toMatchObject({ status: "signing_in" });
  });
});
