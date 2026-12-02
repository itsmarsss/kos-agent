import { readFileSync } from "node:fs";

import { GOOGLE_PREFIX, type GoogleView } from "@kos/harness";
import { googleSignInUrl } from "@kos/shared";

/**
 * `kos google ...`: the owner's Google account from a terminal, through the
 * running host, which holds the vault. The same steps as Settings >
 * Connections: import the client JSON, sign in in the browser, choose how
 * far KOS may go, disconnect.
 */

export const GOOGLE_USAGE = "usage: kos google [status] | import <client_secret.json> | signin [you@gmail.com] | signin --cancel | mode read|changes|send | on | off | disconnect";

/** What the command needs of the host: the KosClient's two calls. */
export interface GoogleHost {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
}

export interface GoogleIo {
  say(line: string): void;
  /** Opens the sign-in address in the owner's browser; a test records it. */
  open(url: string): void;
  /** How long to wait between looks while a sign-in starts and waits, and in all. */
  pollMs?: number;
  waitMs?: number;
}

const SCOPE_PREFIX = "https://www.googleapis.com/auth/";

/** The connection in a few lines: client, account, mode, server. */
export function describe(view: GoogleView): string[] {
  const lines = [`client: ${view.client ? view.client.id : `none${view.vault ? ` (${view.vault})` : ""}`}`];
  if (!view.account) lines.push(`account: not signed in${view.email ? ` (signs in as ${view.email})` : ""}`);
  else {
    lines.push(`account: ${view.account.email}`);
    lines.push(`scopes: ${view.account.scopes.map((s) => s.replace(SCOPE_PREFIX, "")).join(" ")}`);
  }
  const mode = !view.settings.changes ? "read only" : view.settings.send ? "changes, and mail drafts, labels and sending" : "changes; mail read only";
  lines.push(`mode: ${view.settings.on ? mode : "off"}`);
  if (view.missing.length) lines.push(`sign in again to grant: ${view.missing.map((s) => s.replace(SCOPE_PREFIX, "")).join(" ")}`);
  if (view.signingIn) {
    const url = googleSignInUrl(view.signInUrl);
    lines.push(url ? `signing in: waiting for the browser at ${url}` : "signing in: starting the Google server");
  }
  if (view.error) lines.push(`last sign-in: ${view.error}`);
  if (view.jail === "none") lines.push(`jail: none (${view.jailProblem ?? "this computer has none"})`);
  if (view.server) lines.push(`server: ${view.server.connected ? `connected, ${view.server.tools} tools` : `not connected${view.server.error ? ` (${view.server.error})` : ""}`}`);
  return lines;
}

/** The server's start (minutes the first time, while uvx fetches it) and the owner's time in the browser. */
const SIGN_IN_WAIT_MS = 25 * 60_000;

const MODES: Record<string, { changes: boolean; send: boolean }> = {
  read: { changes: false, send: false },
  changes: { changes: true, send: false },
  send: { changes: true, send: true },
};

export async function runGoogle(host: GoogleHost, rest: string[], io: GoogleIo): Promise<void> {
  const [sub = "status", arg] = rest;
  const show = (view: GoogleView): void => describe(view).forEach((l) => io.say(l));

  if (sub === "status") return show(await host.get<GoogleView>(GOOGLE_PREFIX));

  if (sub === "import") {
    if (!arg) throw new Error(GOOGLE_USAGE);
    const view = await host.post<GoogleView>(`${GOOGLE_PREFIX}/client`, { json: readFileSync(arg, "utf8") });
    show(view);
    io.say(`kept in the vault; delete ${arg} now, KOS no longer needs it`);
    return;
  }

  if (sub === "signin" && arg === "--cancel") {
    const done = await host.post<GoogleView & { cancelled: boolean }>(`${GOOGLE_PREFIX}/signin/cancel`);
    io.say(done.cancelled ? "the waiting sign-in was ended; kos google signin starts a new one" : "no sign-in was waiting");
    return show(done);
  }

  /**
   * The host answers at once; Google's address arrives on status once the
   * server is up, which the first time waits on its download. Leaving early
   * leaves the sign-in waiting, its address in kos google status.
   */
  if (sub === "signin") {
    let view = await host.post<GoogleView>(`${GOOGLE_PREFIX}/signin`, arg ? { email: arg } : {});
    io.say("starting the Google server; the first time it downloads, which can take a few minutes");
    const until = Date.now() + (io.waitMs ?? SIGN_IN_WAIT_MS);
    let opened = false;
    for (;;) {
      // Only an https address on accounts.google.com is shown or opened, whatever the host said.
      const url = googleSignInUrl(view.signInUrl);
      if (url && !opened) {
        opened = true;
        io.say("sign in in your browser; if it did not open, go to:");
        io.say(url);
        io.open(url);
      }
      if (!view.signingIn || Date.now() >= until) return show(view);
      await new Promise((resolve) => setTimeout(resolve, io.pollMs ?? 2000));
      view = await host.get<GoogleView>(GOOGLE_PREFIX);
    }
  }

  if (sub === "mode") {
    const mode = MODES[arg ?? ""];
    if (!mode) throw new Error(GOOGLE_USAGE);
    return show(await host.post<GoogleView>(`${GOOGLE_PREFIX}/settings`, mode));
  }

  if (sub === "on" || sub === "off") return show(await host.post<GoogleView>(`${GOOGLE_PREFIX}/settings`, { on: sub === "on" }));

  if (sub === "disconnect") {
    const done = await host.post<GoogleView & { revoked: boolean; accounts: string[] }>(`${GOOGLE_PREFIX}/disconnect`);
    io.say(done.accounts.length === 0 ? "nothing was signed in" : done.revoked ? `revoked at Google and deleted: ${done.accounts.join(", ")}` : `deleted, but Google did not confirm the revoke: ${done.accounts.join(", ")}; remove KOS at myaccount.google.com/permissions`);
    return show(done);
  }

  throw new Error(GOOGLE_USAGE);
}
