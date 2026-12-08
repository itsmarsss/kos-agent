import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Inference } from "../agent/loop.js";
import { Kernel } from "../kernel/kernel.js";
import { handleApiRequest } from "../kernel/server.js";
import { SecretsRegistry } from "../secrets/secrets.js";
import { Vault } from "../secrets/vault.js";
import type { ConnectionsView } from "./routes.js";
import type { AccountView } from "./types.js";

const stub = { generate: async () => ({ content: [{ type: "text", text: "ok" }], stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0 } }) } as unknown as Inference;
const MS_CLIENT = "11111111-2222-3333-4444-555555555555";
const SECRET = "GOCSPX-not-a-real-secret-0000";

describe("the connections routes", () => {
  let root: string;
  let kernel: Kernel;

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "kos-connections-api-")));
    const vault = new Vault({ dir: join(root, "secrets") });
    await vault.init();
    const secrets = new SecretsRegistry();
    secrets.attachVault(vault);
    kernel = await Kernel.boot({ rootDir: join(root, "ws"), secrets, inference: stub, chrome: { port: 1, exists: () => false }, connections: { dir: join(root, "connections"), install: async () => undefined } });
  });

  afterEach(() => {
    kernel.close();
    rmSync(root, { recursive: true, force: true });
  });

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
