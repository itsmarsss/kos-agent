/**
 * The owner's outside accounts (Google, Microsoft), each a record of its
 * own: one MCP server per account, its own tokens, its own calendar source.
 * docs/connections.md is the contract the Settings page and `kos` build on;
 * keep the two in step.
 */

export type Provider = "google" | "microsoft";

export const PROVIDERS: readonly Provider[] = ["google", "microsoft"];

/** A personal account, or a work or school one (a Microsoft tenant, a Google Workspace domain). Null until the first sign-in says. */
export type AccountKind = "personal" | "work";

/** What KOS reads of an account; each the owner switches on and off. */
export type Capability = "mail" | "calendar" | "files";

export const CAPABILITIES: readonly Capability[] = ["mail", "calendar", "files"];

export type Capabilities = Record<Capability, boolean>;

/**
 * How an account stands, from KOS's own state.
 * connected: signed in, on, and its server is up or coming up.
 * signing_in: a sign-in is waiting in the browser.
 * needs_reconnect: signed out, its sign-in lapsed or was refused, or it holds more than read-only.
 * needs_admin: a work or school tenant must approve KOS first; `adminConsentUrl` is what the owner forwards.
 * off: switched off by the owner; the sign-in is kept, the server stopped.
 */
export type AccountStatus = "connected" | "signing_in" | "needs_reconnect" | "needs_admin" | "off";

/** The owner's colours for an account, the kit's calendar tokens by name. */
export const ACCOUNT_COLORS = ["blue", "green", "orange", "purple", "red", "teal", "yellow", "gray"] as const;

export type AccountColor = (typeof ACCOUNT_COLORS)[number];

/** One account as kept in the registry: never a token. */
export interface AccountRecord {
  /** `acc_` and 10 hex characters: what every tool, route and cache row keys on. */
  id: string;
  provider: Provider;
  kind: AccountKind | null;
  /** The address it signed in as, pinned at the first sign-in; any other is refused after. */
  address: string | null;
  /** The owner's name for it, shown beside the id. */
  label: string;
  color: AccountColor;
  capabilities: Capabilities;
  /** False: switched off, the sign-in kept. */
  on: boolean;
  /** Microsoft: the directory (tenant) id the account belongs to; "consumers" for a personal one. */
  tenant: string | null;
  /** Set while a tenant waits for its admin's approval: when it was asked. The address is never kept; it is built from the vault each time it is shown. */
  admin: { at: number } | null;
  /** Why the last sign-in failed, in KOS's words. */
  error: string | null;
  createdAt: number;
  /** The first sign-in that worked; null for an account still being added. */
  connectedAt: number | null;
}

export interface Registry {
  version: 1;
  accounts: AccountRecord[];
  /** The account tools use when none is named. */
  primary: string | null;
  /** The account the single Google sign-in of an older KOS became, whose calendar cache it keeps. */
  legacy: string | null;
  /** A migration under way: written before the older folder is moved, cleared once it has been (registry.ts). */
  pending: { id: string; from: string } | null;
}

/** An account's sign-in, as its token folder says: the address and what it granted, never a token. */
export interface SignIn {
  address: string;
  scopes: string[];
  /** A refresh token is held. */
  refreshable: boolean;
  savedAt: number;
  /** Microsoft: the tenant the token was issued in. */
  tenant?: string;
  kind?: AccountKind;
}

/** An account as the page and the model are shown it. */
export interface AccountView {
  id: string;
  provider: Provider;
  kind: AccountKind | null;
  address: string | null;
  label: string;
  color: AccountColor;
  capabilities: Capabilities;
  primary: boolean;
  status: AccountStatus;
  /** Scopes granted, from its token; [] before the first sign-in. */
  scopes: string[];
  /** Waiting sign-in's consent address, once the server has given it. */
  signInUrl?: string;
  /** Microsoft's device login: the code the owner types at signInUrl. */
  signInCode?: string;
  /** For needs_admin: the address the owner forwards to the tenant's admin. */
  adminConsentUrl?: string;
  /** Why it is not connected, in KOS's words. */
  error?: string;
  /** Its server, as the MCP module sees it; null when it is not meant to run. */
  server: { connected: boolean; error?: string } | null;
  /** What holds its server: KOS's jail (Landlock in the container), the container alone, or nothing; null before it first starts. */
  jail: "kos" | "container" | "none" | null;
  /** Why its server is not jailed by KOS, or would not start. */
  jailProblem?: string;
  createdAt: string;
  connectedAt: string | null;
}
