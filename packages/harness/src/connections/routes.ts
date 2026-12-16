import type { ApiResponse } from "../kernel/server.js";
import type { Kernel } from "../kernel/kernel.js";
import { redirectUri } from "../google/connection.js";
import { googlePort } from "../google/account.js";
import { NATIVE_REDIRECT } from "./microsoft.js";
import type { AccountPatch } from "./manager.js";
import { PROVIDERS, type AccountView, type Provider } from "./types.js";

/**
 * Settings > Connections, and `kos connections`, as routes: docs/connections.md
 * is the contract. They sit behind the dashboard's token, write key and
 * cross-site check as every route does. No answer holds a client secret or
 * a token: an app registration is named by its public id, an account by its
 * address and the scopes it granted.
 */

export const CONNECTIONS_PREFIX = "/api/connections";

/** Every account, the app registrations, and the addresses each provider sends the browser back to. */
export interface ConnectionsView {
  accounts: AccountView[];
  primary: string | null;
  clients: Record<Provider, { id: string } | { problem: string }>;
  redirectUris: Record<Provider, string>;
  /** Why the record of accounts cannot be read: accounts are shown from its backup (or not at all) and no change is saved until it is fixed. */
  problem?: string;
}

export function connectionsView(kernel: Kernel): ConnectionsView {
  const accounts = kernel.connections.list(kernel.mcp.status());
  const problem = kernel.connections.problem();
  return {
    ...(problem ? { problem } : {}),
    accounts,
    primary: accounts.find((a) => a.primary)?.id ?? null,
    clients: kernel.connections.clients(),
    redirectUris: { google: redirectUri(googlePort()), microsoft: NATIVE_REDIRECT },
  };
}

const ok = (body: unknown): ApiResponse => ({ status: 200, body, headers: { "cache-control": "no-store" } });
const fail = (status: number, err: unknown): ApiResponse => ({ status, body: { error: err instanceof Error ? err.message : String(err) }, headers: { "cache-control": "no-store" } });

const isProvider = (v: unknown): v is Provider => typeof v === "string" && (PROVIDERS as readonly string[]).includes(v);

const ACCOUNT = /^\/api\/connections\/accounts\/(acc_[0-9a-f]{10})(\/signin|\/signin\/cancel|\/signin\/return|\/primary|\/remove)?$/;

export async function connectionsRoute(kernel: Kernel, method: string, path: string, body: Record<string, unknown>): Promise<ApiResponse | undefined> {
  if (path !== CONNECTIONS_PREFIX && !path.startsWith(`${CONNECTIONS_PREFIX}/`)) return undefined;
  const { connections } = kernel;
  const audit = (tool: string, args: Record<string, unknown>, result: string, isError = false): void => void kernel.audit.record({ tool: `connections.${tool}`, args, result, isError, userId: kernel.profile.ownerId });
  const view = (): ConnectionsView => connectionsView(kernel);

  if (method === "GET" && path === CONNECTIONS_PREFIX) return ok(view());

  /** An app registration into the vault: Google's client JSON (as text or parsed), Microsoft's application (client) id. */
  const client = /^\/api\/connections\/clients\/([a-z]+)$/.exec(path);
  if (method === "POST" && client) {
    const provider = client[1];
    if (!isProvider(provider)) return fail(404, `${provider} is not a provider: google or microsoft`);
    let raw: unknown = provider === "google" ? body.client : (body.clientId ?? body.client);
    if (typeof body.json === "string") {
      try {
        raw = JSON.parse(body.json);
      } catch {
        return fail(400, "that is not JSON: paste the whole file Google Cloud downloaded");
      }
    }
    try {
      const { id } = await connections.importClient(provider, raw);
      audit("client", { provider, id }, "kept in the vault");
      return ok(view());
    } catch (err) {
      return fail(400, err);
    }
  }

  /** Add an account: its sign-in starts at once; the consent address comes on the account's view once its server is up. */
  if (method === "POST" && path === `${CONNECTIONS_PREFIX}/accounts`) {
    if (!isProvider(body.provider)) return fail(400, "provider is google or microsoft");
    try {
      const account = await connections.add({
        provider: body.provider,
        ...(body.kind === "personal" || body.kind === "work" ? { kind: body.kind } : {}),
        ...(typeof body.label === "string" ? { label: body.label } : {}),
        ...(typeof body.color === "string" ? { color: body.color as AccountView["color"] } : {}),
        ...(body.capabilities !== undefined ? { capabilities: body.capabilities as AccountPatch["capabilities"] } : {}),
      });
      audit("add", { provider: body.provider, id: account.id }, "signing in");
      return ok({ account, ...view() });
    } catch (err) {
      return fail(400, err);
    }
  }

  const named = ACCOUNT.exec(path);
  if (method === "POST" && named) {
    const [, id, action] = named as unknown as [string, string, string | undefined];
    try {
      switch (action) {
        case undefined: {
          const patch: AccountPatch = {};
          if (body.label !== undefined) patch.label = body.label as string;
          if (body.color !== undefined) patch.color = body.color as AccountPatch["color"];
          if (body.capabilities !== undefined) patch.capabilities = body.capabilities as AccountPatch["capabilities"];
          if (body.on !== undefined) patch.on = body.on as boolean;
          if (!Object.keys(patch).length) return fail(400, "nothing to change: label, color, capabilities or on");
          await connections.update(id, patch);
          audit("update", { id, ...patch }, "saved");
          return ok(view());
        }
        case "/signin":
          await connections.signIn(id);
          audit("signin", { id }, "starting");
          return ok(view());
        case "/signin/cancel": {
          const cancelled = await connections.cancelSignIn(id);
          if (cancelled) audit("signin", { id }, "cancelled");
          return ok({ cancelled, ...view() });
        }
        case "/signin/return":
          // What was pasted holds the sign-in's code: it goes to the sign-in's server alone, never into the audit log or an answer,
          // and the scrubber looks for it from now on, should anything echo it.
          watchCode(kernel, body.url);
          try {
            await connections.finishSignIn(id, body.url);
          } catch (err) {
            audit("signin", { id }, `return address refused: ${err instanceof Error ? err.message : String(err)}`, true);
            throw err;
          }
          audit("signin", { id }, "return address pasted and delivered");
          return ok(view());
        case "/primary":
          await connections.setPrimary(id);
          audit("primary", { id }, "saved");
          return ok(view());
        case "/remove": {
          const done = await connections.remove(id);
          kernel.calendar?.accounts.forget(id);
          audit("remove", { id, accounts: done.accounts }, done.revoked === null ? "deleted; Microsoft has no revoke, the owner removes KOS's consent in their account" : done.revoked ? "revoked and deleted" : "deleted; the provider did not confirm the revoke");
          return ok({ removed: done, ...view() });
        }
      }
    } catch (err) {
      return fail(/^there is no account|no account is called/.test(err instanceof Error ? err.message : "") ? 404 : 400, err);
    }
  }

  return undefined;
}

/** The scrubber's name for the latest pasted sign-in code: one at a time, each spent once delivered. */
const PASTED_CODE = "connections.signin.code";

/** Have the scrubber look for the code in a pasted return address, whatever else is wrong with it. */
function watchCode(kernel: Kernel, pasted: unknown): void {
  if (typeof pasted !== "string") return;
  try {
    const code = new URL(pasted.trim()).searchParams.get("code");
    if (code && code.length >= 16) kernel.secrets.watch(PASTED_CODE, code);
  } catch {
    // Not an address: there is no code in it to look for.
  }
}
