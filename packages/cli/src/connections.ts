import { readFileSync } from "node:fs";

import { CONNECTIONS_PREFIX, type AccountView, type ConnectionsView } from "@kos/harness";
import { adminConsentUrl, signInUrlOf, terminalLine } from "@kos/shared";

/**
 * `kos connections ...`: the owner's accounts from a terminal, through the
 * running host, which holds the vault. The same steps as Settings >
 * Connections (docs/connections.md): add each provider's app registration,
 * add an account and sign in in the browser, switch it, remove it.
 */

export const CONNECTIONS_USAGE = [
  "usage: kos connections [list]",
  "       kos connections client google <client_secret.json> | client microsoft <application-client-id>",
  "       kos connections add google [label] | add microsoft personal|work [label]",
  "       kos connections reconnect|cancel|on|off|primary|remove <account>",
  "       kos connections rename <account> <label> | color <account> <colour>",
  "       <account> is a label, an address or an id",
].join("\n");

/** What the command needs of the host: the KosClient's two calls. */
export interface ConnectionsHost {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
}

export interface ConnectionsIo {
  say(line: string): void;
  /** Opens a sign-in address in the owner's browser; a test records it. */
  open(url: string): void;
  pollMs?: number;
  waitMs?: number;
}

/** An account's sign-in address, when it is its provider's own page. */
function signInUrl(account: AccountView): string | undefined {
  return signInUrlOf(account.provider, account.signInUrl);
}

/** One account in a line or two, every word from the host on one line with no control characters; the approval address only when it is Microsoft's own for this app. */
function describeAccount(a: AccountView, msClient: string | undefined): string[] {
  const reads = Object.entries(a.capabilities).filter(([, on]) => on).map(([c]) => c).join(", ") || "nothing";
  const lines = [terminalLine(`${a.label}${a.primary ? " (primary)" : ""}: ${a.provider}, ${a.address ?? "not signed in"}${a.kind ? `, ${a.kind === "work" ? "work or school" : "personal"}` : ""}; ${a.status.replace(/_/g, " ")}; reads ${reads}; ${a.id}`)];
  if (a.error) lines.push(`  ${terminalLine(a.error)}`);
  const admin = a.status === "needs_admin" && msClient ? adminConsentUrl(a.adminConsentUrl, msClient) : undefined;
  if (admin) lines.push(`  forward to the organization's admin: ${admin}`);
  if (a.jail === "none") lines.push(`  jail: none (${terminalLine(a.jailProblem ?? "this computer has none")})`);
  return lines;
}

const msClientOf = (view: ConnectionsView): string | undefined => ("id" in view.clients.microsoft ? view.clients.microsoft.id : undefined);

export function describe(view: ConnectionsView): string[] {
  const clients = Object.entries(view.clients).map(([p, c]) => terminalLine(`${p} app: ${"id" in c ? c.id : c.problem}`));
  return [...clients, ...(view.accounts.length ? view.accounts.flatMap((a) => describeAccount(a, msClientOf(view))) : ["no accounts yet: kos connections add google | add microsoft personal|work"])];
}

/** The account a word names, as the host's tools resolve it. */
function find(view: ConnectionsView, ref: string | undefined): AccountView {
  const named = ref?.trim().toLowerCase();
  if (!named) throw new Error(CONNECTIONS_USAGE);
  const hits = view.accounts.filter((a) => a.id === named || a.address === named || a.label.toLowerCase() === named);
  if (hits.length !== 1) throw new Error(hits.length ? `more than one account is called "${ref}"; name it by address or id` : `no account is called "${ref}"`);
  return hits[0]!;
}

/** Sign-ins wait on the owner in the browser: Microsoft's codes last 15 minutes. */
const SIGN_IN_WAIT_MS = 20 * 60_000;

/** Wait for an account's sign-in address, show and open it once, and wait until the sign-in ends. */
async function follow(host: ConnectionsHost, id: string, io: ConnectionsIo): Promise<void> {
  const until = Date.now() + (io.waitMs ?? SIGN_IN_WAIT_MS);
  let shown = false;
  for (;;) {
    const view = await host.get<ConnectionsView>(CONNECTIONS_PREFIX);
    const account = view.accounts.find((a) => a.id === id);
    if (!account) return;
    const url = signInUrl(account);
    if (url && !shown) {
      shown = true;
      io.say(account.signInCode ? `go to ${url} and enter the code ${terminalLine(account.signInCode)}` : `sign in in your browser; if it did not open, go to ${url}`);
      io.open(url);
    }
    if (account.status !== "signing_in" || Date.now() >= until) return describeAccount(account, msClientOf(view)).forEach((l) => io.say(l));
    await new Promise((resolve) => setTimeout(resolve, io.pollMs ?? 2000));
  }
}

export async function runConnections(host: ConnectionsHost, rest: string[], io: ConnectionsIo): Promise<void> {
  const [sub = "list", a, b, c] = rest;
  const show = (view: ConnectionsView): void => describe(view).forEach((l) => io.say(l));
  const view = (): Promise<ConnectionsView> => host.get<ConnectionsView>(CONNECTIONS_PREFIX);
  const at = async (ref: string | undefined, action = ""): Promise<string> => `${CONNECTIONS_PREFIX}/accounts/${find(await view(), ref).id}${action}`;

  if (sub === "list") return show(await view());

  if (sub === "client" && a === "google" && b) {
    show(await host.post<ConnectionsView>(`${CONNECTIONS_PREFIX}/clients/google`, { json: readFileSync(b, "utf8") }));
    return io.say(`kept in the vault; delete ${b} now, KOS no longer needs it`);
  }
  if (sub === "client" && a === "microsoft" && b) return show(await host.post<ConnectionsView>(`${CONNECTIONS_PREFIX}/clients/microsoft`, { clientId: b }));

  if (sub === "add" && (a === "google" || a === "microsoft")) {
    const kind = a === "microsoft" ? b : undefined;
    if (a === "microsoft" && kind !== "personal" && kind !== "work") throw new Error(CONNECTIONS_USAGE);
    const label = a === "microsoft" ? c : b;
    const done = await host.post<{ account: AccountView }>(`${CONNECTIONS_PREFIX}/accounts`, { provider: a, ...(kind ? { kind } : {}), ...(label ? { label } : {}) });
    io.say(`starting the ${a === "google" ? "Google" : "Microsoft"} sign-in; the first time KOS installs its server, which can take a few minutes`);
    return follow(host, done.account.id, io);
  }

  if (sub === "reconnect") {
    const path = await at(a, "/signin");
    await host.post(path);
    return follow(host, path.split("/")[4]!, io);
  }
  if (sub === "cancel") return show(await host.post<ConnectionsView>(await at(a, "/signin/cancel")));
  if (sub === "on" || sub === "off") return show(await host.post<ConnectionsView>(await at(a), { on: sub === "on" }));
  if (sub === "primary") return show(await host.post<ConnectionsView>(await at(a, "/primary")));
  // The label is every word after the account, as typed: `kos connections rename school My School`.
  if (sub === "rename" && b) return show(await host.post<ConnectionsView>(await at(a), { label: rest.slice(2).join(" ") }));
  if (sub === "color" && b) return show(await host.post<ConnectionsView>(await at(a), { color: b }));
  if (sub === "remove") {
    const done = await host.post<ConnectionsView & { removed: { accounts: string[]; revoked: boolean | null } }>(await at(a, "/remove"));
    const { accounts, revoked } = done.removed;
    io.say(revoked === null ? `deleted ${accounts.join(", ") || "its folder"}; remove KOS's access in your Microsoft account too (account.microsoft.com/privacy/app-access or myapps.microsoft.com)` : revoked ? `revoked and deleted ${accounts.join(", ") || "its folder"}` : `deleted ${accounts.join(", ")}, but Google did not confirm the revoke; remove KOS at myaccount.google.com/permissions`);
    return show(done);
  }

  throw new Error(CONNECTIONS_USAGE);
}
