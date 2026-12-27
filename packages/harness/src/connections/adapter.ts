import type { ServerPlaces } from "../google/account.js";
import type { McpServerConfig } from "../tools/mcp.js";
import type { JailKind } from "./jail.js";
import type { AccountRecord, Provider, SignIn } from "./types.js";

/**
 * What KOS needs of a provider, so one connections layer runs Google's
 * server and Microsoft's alike: its app registration in the vault, the
 * sign-in its folder holds, the jailed server for an account, a sign-in,
 * forgetting, and the reads KOS re-exposes as its own tools.
 */

/** A tool of the account's own server, called by KOS outside any turn. */
export type Call = (tool: string, args: Record<string, unknown>) => Promise<string>;

/** What the owner opens to sign in: a consent page, or a device-login page and its code. */
export interface SignInStart {
  url: string;
  code?: string;
}

/**
 * A sign-in finished from the address the owner's browser was sent back to,
 * pasted where the browser could not reach the callback itself (KOS on
 * another machine): checked, then delivered to the sign-in's own server.
 */
export interface PastedReturn {
  /** The request to deliver, from what was pasted and the sign-in's consent address; throws saying what is wrong, never repeating it. */
  check(pasted: unknown, signInUrl: string): string;
  /** Deliver it; whether the server took it. */
  deliver(checked: string, signal: AbortSignal): Promise<boolean>;
}

/** How a sign-in ended on the provider's side, for one that says. */
export type SignInEnd = { ok: true } | { ok: false; message: string; admin?: boolean };

export interface SignInSession {
  /** Asks the provider for the address the owner opens. */
  start(): Promise<SignInStart>;
  /** Settles when the provider's side ends (Microsoft's login exits); absent where KOS watches the token folder alone. */
  ended?: Promise<SignInEnd>;
  close(): Promise<void>;
}

export interface AccountContext {
  account: AccountRecord;
  places: ServerPlaces;
  /** The folder every account's folder is in. */
  accounts: string;
}

/** A server's config and what holds it. */
export interface ServerSpawn {
  config: McpServerConfig;
  jail: JailKind;
  problem?: string;
}

/** A program run once (an install), to its end or its time limit. */
export interface InstallRun {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** The sandbox holds it, so what it says it was refused is the sandbox's doing. */
  held?: boolean;
}

/** The reads KOS's own tools make, each one call or a few to the account's server; what they answer is the provider's text, fenced by the caller. */
export interface ProviderReads {
  mailSearch(call: Call, input: { address: string; query: string; max: number }): Promise<string>;
  mailRead(call: Call, input: { address: string; id: string }): Promise<string>;
  calendars(call: Call, input: { address: string }): Promise<string>;
  filesSearch(call: Call, input: { address: string; query: string; max: number }): Promise<string>;
  fileRead(call: Call, input: { address: string; id: string }): Promise<string>;
}

export interface ProviderAdapter {
  readonly provider: Provider;
  /** The provider's name, as the owner reads it. */
  readonly name: string;
  /** The app registration's public id, while the vault is open and holds one. */
  clientId(): string | undefined;
  /** Whether the open vault holds one, without decrypting it. */
  hasClient(): boolean;
  /** Why the registration cannot be read now (the vault locked or missing), or undefined. */
  clientProblem(): string | undefined;
  /** Keep the registration in the vault; what the owner pasted, checked. */
  importClient(raw: unknown): { id: string };
  /** Who the account's folder holds signed in, as the account expects it (its pinned address), or anyone when none is pinned yet. */
  readSignIn(places: ServerPlaces, address: string | null): SignIn | undefined;
  /** Addresses signed in in the folder besides the pinned one: a sign-in the owner did not ask for. */
  strangers(places: ServerPlaces, address: string | null): string[];
  /** Scopes granted beyond the read-only set KOS signs in for: any is a reason not to start. */
  excess(scopes: readonly string[]): string[];
  /** The account's server, jailed. Throws where it must be jailed and cannot be. */
  server(context: AccountContext): ServerSpawn;
  /** Install the pinned server into the account's folder, where it is not run from a cache; undefined when nothing is to be done or it cannot be jailed. */
  install?(context: AccountContext): InstallRun | undefined;
  /** Whether the account's server is installed and can start; a server not installed is installed first, and tried again on a backoff when that fails. */
  installed?(context: AccountContext): boolean;
  /** Finishing a sign-in from a pasted return address, for a provider whose sign-in returns to a local callback. */
  readonly pastedReturn?: PastedReturn;
  /** Bring up a sign-in for the account, given up on when the signal aborts. */
  signIn(context: AccountContext, signal: AbortSignal): Promise<SignInSession>;
  /**
   * Delete the folder's sign-ins (those named, or all), revoking each at the
   * provider when `revoke` and it can be. `revoked` is null where the
   * provider has no way to revoke from here.
   */
  forget(places: ServerPlaces, options: { only?: string[]; revoke: boolean }): Promise<{ accounts: string[]; revoked: boolean | null }>;
  /** The address a tenant's admin opens to approve KOS for everyone in it. */
  adminConsentUrl?(account: AccountRecord): string | undefined;
  /** A result as the model reads it: a sign-in prompt of the server's own becomes KOS's words. */
  present(text: string): string;
  /** Whether a result or a tool error of the server is its prompt to sign in again (the sign-in lapsed or was revoked). */
  signedOut(text: string): boolean;
  readonly reads: ProviderReads;
}
