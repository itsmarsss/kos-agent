import { rmSync } from "node:fs";

import { withoutQueries } from "../secrets/scrub.js";
import { spawnInstall } from "../google/connection.js";
import { lookAgain, WallUnsure } from "../sandbox/jail.js";
import { googleDir } from "../google/account.js";
import type { McpServerConfig, McpStatus } from "../tools/mcp.js";
import type { AccountContext, InstallRun, ProviderAdapter, SignInSession } from "./adapter.js";
import type { JailKind } from "./jail.js";
import { accountPlaces, cleanLabel, connectionsDir, isAccountId, isColor, loadRegistry, migrateLegacyGoogle, newAccountId, readRegistry, writeRegistry, type Migrated } from "./registry.js";
import { CAPABILITIES, PROVIDERS, type AccountColor, type AccountKind, type AccountRecord, type AccountStatus, type AccountView, type Capabilities, type Capability, type Provider, type Registry, type SignIn } from "./types.js";

/**
 * The owner's connected accounts at run time: which servers run, sign-ins
 * under way, and every change the Settings page and `kos` make. The record
 * (registry.ts) is the truth; this holds only what lives in a process (a
 * sign-in waiting in the browser, an install, what jails each server).
 *
 * An account's server runs while it is on, signed in as its pinned address
 * with read-only scopes alone, has a capability on, its provider's app
 * registration is in the open vault, and no sign-in of its own is under way.
 * Anything else and it is down: the MCP module is reloaded on every change,
 * and on the vault opening or locking, as for any server.
 */

/** How long a sign-in waits for the owner in the browser: Microsoft's device codes last 15 minutes. */
export const SIGN_IN_WAIT_MS = 15 * 60_000;
/** How long an install (Microsoft's server, Google's download) may run. */
export const INSTALL_MS = 15 * 60_000;
/** The longest wait before a failed install is tried again on its own; the first wait is `installRetryMs`, doubling to this. */
export const INSTALL_RETRY_MS = 30 * 60_000;
/** The first wait after a failed install (the network down at a first start): doubled after each that fails. */
export const INSTALL_FIRST_RETRY_MS = 60_000;

/** The MCP server name an account's server runs under: its id, never a word of the owner's. */
export const serverName = (id: string): string => id;

export type Install = (run: InstallRun, timeoutMs: number, signal: AbortSignal) => Promise<string | undefined | void>;

export interface ConnectionsOptions {
  providers: Record<Provider, ProviderAdapter>;
  /** The accounts' folder; KOS_CONNECTIONS_DIR or ~/.kos/connections. */
  dir?: string;
  /** The folder an older KOS kept its one Google sign-in in, migrated once. */
  legacy?: string;
  install?: Install;
  pollMs?: number;
  waitMs?: number;
  /** The first wait before a failed install is tried again; INSTALL_FIRST_RETRY_MS. */
  installRetryMs?: number;
  now?: () => number;
  /** The wait before an account KOS could not tell what holds is tried again; LOOK_AGAIN_MS. */
  lookAgainMs?: number;
}

/** What `add` is given. */
export interface AddInput {
  provider: Provider;
  /** Microsoft: which sign-in page, personal (consumers) or work or school (organizations). Google learns it from the address. */
  kind?: AccountKind;
  label?: string;
  color?: AccountColor;
  capabilities?: Partial<Capabilities>;
}

export interface AccountPatch {
  label?: string;
  color?: AccountColor;
  capabilities?: Partial<Capabilities>;
  on?: boolean;
}

interface Waiting {
  attempt: number;
  url?: string;
  code?: string;
  controller: AbortController;
  session?: SignInSession;
  timer?: NodeJS.Timeout;
  /** A pasted return address was sent to the sign-in's server: its state is spent there, so no second one is. */
  returned?: boolean;
  /** When the sign-in the folder held before this one was saved: one saved since is this one's. */
  before?: number;
}

/** An account as the calendar and the tools read it: connected, with what it may be read for. */
export interface LiveAccount {
  id: string;
  provider: Provider;
  address: string;
  label: string;
  color: AccountColor;
  kind: AccountKind | null;
  capabilities: Capabilities;
}

const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

/** Who saw a lapse that was kept from before a restart: any read that works ends it. */
export const KEPT = "kept";

export class Connections {
  readonly dir: string;
  private readonly providers: Record<Provider, ProviderAdapter>;
  private readonly waiting = new Map<string, Waiting>();
  /** Accounts whose server answered that the sign-in lapsed, though their folder still holds one; cleared by a sign-in or a read that works. */
  private readonly lapsed = new Map<string, Set<string>>();
  private readonly jails = new Map<string, { kind: JailKind; problem?: string }>();
  private readonly installs = new Map<string, Promise<void>>();
  /** What the sandbox refused each account's last install, where that failed. */
  private readonly installRefused = new Map<string, string>();
  /** Each account whose install failed: when it may be tried again, the wait it was given, and the timer that tries it. */
  private readonly installRetry = new Map<string, { at: number; wait: number; timer: ReturnType<typeof setTimeout> }>();
  private readonly stopping = new AbortController();
  private readonly listeners = new Set<() => unknown>();
  private readonly watchers = new Set<() => void>();
  private attempts = 0;
  private readonly now: () => number;
  private readonly lookAgain: () => void;

  constructor(private readonly options: ConnectionsOptions) {
    this.dir = options.dir ?? connectionsDir();
    this.providers = options.providers;
    this.now = options.now ?? Date.now;
    this.lookAgain = lookAgain(() => this.stopping.signal.aborted || void this.changed().catch(() => undefined), options.lookAgainMs);
  }

  /** The single Google sign-in of an older KOS made the first account, once. A failed move is logged and tried at the next start. */
  migrate(): Migrated | undefined {
    try {
      const migrated = migrateLegacyGoogle(this.dir, this.options.legacy ?? googleDir(), this.now());
      // uv's environments named the old folder and were deleted: rebuilt now, its server held back until they are.
      if (migrated) void this.ensureInstalled(migrated.account);
      return migrated;
    } catch (err) {
      console.warn(`[connections] the Google sign-in was not moved: ${withoutQueries(err instanceof Error ? err.message : String(err))}`);
      return undefined;
    }
  }

  /** Told when what should run changes, and awaited: the MCP set is reloaded from here. */
  onChange(listener: () => unknown): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async changed(): Promise<void> {
    try {
      for (const listener of this.listeners) await listener();
    } finally {
      this.told();
    }
  }

  /** Told, without waiting, whenever how an account stands may have changed: the dashboard reads the accounts again. */
  watch(watcher: () => void): () => void {
    this.watchers.add(watcher);
    return () => this.watchers.delete(watcher);
  }

  private told(): void {
    for (const watcher of this.watchers) {
      try {
        watcher();
      } catch {
        // A watcher's own trouble is its own.
      }
    }
  }

  /** Let go of, at shutdown. */
  get closed(): boolean {
    return this.stopping.signal.aborted;
  }

  registry(): Registry {
    return readRegistry(this.dir);
  }

  /** Why the record cannot be read now, or undefined: while it stands nothing is saved and no account's data deleted. */
  problem(): string | undefined {
    return loadRegistry(this.dir).problem;
  }

  /** Accounts whose cached calendar is kept (any but removed, or with their calendar switched off); undefined while the record cannot be read. */
  cacheable(): string[] | undefined {
    const { registry, problem } = loadRegistry(this.dir);
    return problem ? undefined : registry.accounts.filter((a) => a.capabilities.calendar).map((a) => a.id);
  }

  private save(registry: Registry): void {
    writeRegistry(this.dir, registry);
  }

  /** Change one account's record in place; throws for one that is not there. */
  private edit(id: string, change: (account: AccountRecord, registry: Registry) => void): AccountRecord {
    const registry = this.registry();
    const account = registry.accounts.find((a) => a.id === id);
    if (!account) throw new Error(`there is no account ${id}`);
    change(account, registry);
    this.save(registry);
    return account;
  }

  private context(account: AccountRecord): AccountContext {
    return { account, places: accountPlaces(this.dir, account.id), accounts: this.dir };
  }

  providerOf(account: Pick<AccountRecord, "provider">): ProviderAdapter {
    return this.providers[account.provider];
  }

  /** The sign-in its folder holds, as the account expects it; never a token. */
  private signInOf(account: AccountRecord): SignIn | undefined {
    try {
      return this.providerOf(account).readSignIn(accountPlaces(this.dir, account.id), account.address);
    } catch {
      return undefined;
    }
  }

  /** How an account stands, from KOS's own state alone. */
  private standing(account: AccountRecord): { status: AccountStatus; signIn: SignIn | undefined; error?: string } {
    if (this.waiting.has(account.id)) return { status: "signing_in", signIn: undefined };
    if (!account.on) return { status: "off", signIn: this.signInOf(account) };
    if (account.admin) return { status: "needs_admin", signIn: undefined, error: account.error ?? "the organization's admin must approve KOS first" };
    // Never connected before its address is pinned: a sign-in in its folder no settle has checked is no account's.
    const signIn = account.address ? this.signInOf(account) : undefined;
    if (!signIn) return { status: "needs_reconnect", signIn, error: account.error ?? (account.connectedAt ? "signed out, or the sign-in lapsed" : "not signed in yet") };
    const excess = this.providerOf(account).excess(signIn.scopes);
    if (excess.length) return { status: "needs_reconnect", signIn, error: tooMuch(account.provider, excess) };
    return { status: "connected", signIn, ...(account.error ? { error: account.error } : {}) };
  }

  /** Every account as the page shows it, with its server as the MCP module sees it. */
  list(live: McpStatus = {}): AccountView[] {
    const registry = this.registry();
    return registry.accounts.map((a) => this.view(a, registry, live));
  }

  /**
   * Its server answered that the sign-in lapsed (true), or read fine since
   * (false), as one part of KOS saw it (the calendar, the mail tools): each
   * ends only its own, as one may be refused where another reads. Shown as
   * needing a sign-in; the server keeps running, so the calendar still
   * shows its cache and notices when it reads again.
   */
  lapse(id: string, lapsed: boolean, by: string): void {
    const seen = this.lapsed.get(id);
    if (lapsed) {
      this.lapsed.set(id, (seen ?? new Set()).add(by));
      if (!seen) this.told();
      return;
    }
    if (!seen) return;
    seen.delete(by);
    seen.delete(KEPT);
    if (seen.size > 0) return;
    this.lapsed.delete(id);
    this.told();
  }

  /** How an account stands as the owner is shown it: a lapse its server reported needs a sign-in too. */
  private shown(account: AccountRecord): ReturnType<Connections["standing"]> {
    const standing = this.standing(account);
    if (standing.status !== "connected" || !this.lapsed.has(account.id)) return standing;
    return { status: "needs_reconnect", signIn: standing.signIn, error: `${this.providerOf(account).name} asks you to sign in again` };
  }

  private view(account: AccountRecord, registry: Registry, live: McpStatus): AccountView {
    const { status, signIn, error } = this.shown(account);
    const wait = this.waiting.get(account.id);
    const server = live[serverName(account.id)];
    // Built afresh from the vault's client id and the four read scopes each time, never the address kept when it was asked: a record changed on disk cannot point the owner elsewhere.
    const admin = status === "needs_admin" ? this.providerOf(account).adminConsentUrl?.(account) : undefined;
    return {
      id: account.id,
      provider: account.provider,
      kind: account.kind,
      address: account.address,
      label: account.label,
      color: account.color,
      capabilities: { ...account.capabilities },
      primary: registry.primary === account.id,
      status,
      scopes: signIn?.scopes ?? [],
      ...(wait?.url ? { signInUrl: wait.url } : {}),
      ...(wait?.code ? { signInCode: wait.code } : {}),
      ...(admin ? { adminConsentUrl: admin } : {}),
      ...(error ? { error } : {}),
      server: server ? { connected: server.connected, ...(server.error ? { error: server.error } : {}) } : null,
      jail: this.jails.get(account.id)?.kind ?? null,
      ...(this.jails.get(account.id)?.problem ? { jailProblem: this.jails.get(account.id)!.problem! } : {}),
      createdAt: new Date(account.createdAt).toISOString(),
      connectedAt: iso(account.connectedAt),
    };
  }

  /** The app registrations, by their public ids alone; why one cannot be read when it cannot. */
  clients(): Record<Provider, { id: string } | { problem: string }> {
    return Object.fromEntries(
      PROVIDERS.map((p) => {
        const id = this.providers[p].clientId();
        return [p, id ? { id } : { problem: this.providers[p].clientProblem() ?? "not added yet" }];
      }),
    ) as Record<Provider, { id: string } | { problem: string }>;
  }

  /** Why the vault keeps an app registration from being read now (locked, or none made), for a provider some account uses; read without decrypting. */
  vaultProblem(): string | undefined {
    const used = new Set(this.registry().accounts.map((a) => a.provider));
    for (const p of PROVIDERS) {
      if (!used.has(p) || this.providers[p].hasClient()) continue;
      const problem = this.providers[p].clientProblem();
      if (problem && /vault/.test(problem)) return problem;
    }
    return undefined;
  }

  /** Keep a provider's app registration in the vault, and bring its accounts up. */
  async importClient(provider: Provider, raw: unknown): Promise<{ id: string }> {
    const done = this.providers[provider].importClient(raw);
    await this.changed();
    return done;
  }

  /**
   * The account a tool or route names: its id, its label or its address,
   * the primary when none is named. Throws, naming the accounts there are,
   * for a name that matches none or more than one.
   */
  resolve(ref?: string): AccountRecord {
    const registry = this.registry();
    const named = ref?.trim().toLowerCase();
    if (!named) {
      const primary = registry.accounts.find((a) => a.id === registry.primary);
      if (primary) return primary;
      throw new Error(registry.accounts.length ? `no account is primary; name one of ${this.names(registry)}` : "no account is connected; the owner adds one under Settings > Connections");
    }
    const byId = registry.accounts.find((a) => a.id === named);
    if (byId) return byId;
    const matches = registry.accounts.filter((a) => a.address === named || a.label.toLowerCase() === named);
    if (matches.length === 1) return matches[0]!;
    if (matches.length > 1) throw new Error(`more than one account is called "${ref}"; name it by address or id: ${this.names({ ...registry, accounts: matches })}`);
    throw new Error(`no account is called "${ref}"; the accounts are ${this.names(registry)}`);
  }

  private names(registry: Registry): string {
    return registry.accounts.map((a) => `"${a.label}" (${this.providers[a.provider].name}${a.address ? `, ${a.address}` : ""}, ${a.id})`).join(", ") || "none";
  }

  /** Accounts that are connected and on, for the tools and the calendar; a capability narrows them. */
  live(capability?: Capability): LiveAccount[] {
    return this.registry()
      .accounts.filter((a) => this.standing(a).status === "connected" && a.address && (!capability || a.capabilities[capability]))
      .map((a) => ({ id: a.id, provider: a.provider, address: a.address!, label: a.label, color: a.color, kind: a.kind, capabilities: { ...a.capabilities } }));
  }

  /**
   * The servers to run, by name, for the MCP module's config. A sign-in
   * for another address left in an account's folder is deleted first (never
   * revoked: it may be another account's grant). A server that cannot be
   * jailed where it must be is left down, and why is kept for its view.
   */
  servers(): Record<string, McpServerConfig> {
    const out: Record<string, McpServerConfig> = {};
    for (const account of this.registry().accounts) {
      if (this.standing(account).status !== "connected" || !CAPABILITIES.some((c) => account.capabilities[c])) continue;
      const provider = this.providerOf(account);
      // An install under way (a migrated account's environments rebuilt) holds its server back: started after, never timed out mid-download.
      if (!provider.clientId() || this.installs.has(account.id)) continue;
      const context = this.context(account);
      const strangers = provider.strangers(context.places, account.address);
      if (strangers.length) {
        void provider.forget(context.places, { only: strangers, revoke: false }).catch(() => undefined);
        if (account.provider === "microsoft") continue;
      }
      try {
        const spawn = provider.server(context);
        if (spawn.jail === "none" && this.jails.get(account.id)?.kind !== "none") console.warn(`[connections] ${account.id} runs without the jail: ${spawn.problem ?? "none on this computer"}`);
        this.jails.set(account.id, { kind: spawn.jail, ...(spawn.problem ? { problem: spawn.problem } : {}) });
        out[serverName(account.id)] = spawn.config;
      } catch (err) {
        if (err instanceof WallUnsure) this.lookAgain();
        const problem = err instanceof Error ? err.message : String(err);
        const refused = this.installRefused.get(account.id);
        this.jails.set(account.id, { kind: "none", problem: refused ? `${problem}: ${refused}` : problem });
        // Not installed yet (an account moved here, a folder emptied): installed in the background, and brought up after; a failed install waits.
        if (/not installed/.test(problem) && this.now() >= (this.installRetry.get(account.id)?.at ?? -Infinity)) void this.ensureInstalled(account);
      }
    }
    return out;
  }

  /** Install the provider's pinned server into the account's folder once, then bring the account up. */
  private ensureInstalled(account: AccountRecord): Promise<void> {
    const running = this.installs.get(account.id);
    if (running) return running;
    const provider = this.providerOf(account);
    const run = provider.install?.(this.context(account));
    if (!run) return Promise.resolve();
    const work = (this.options.install ?? spawnInstall)(run, INSTALL_MS, this.stopping.signal)
      .catch(() => undefined)
      .then((refused) => {
        this.installs.delete(account.id);
        if (this.stopping.signal.aborted) return;
        // Removed while it installed: nothing to bring up or try again.
        if (!this.registry().accounts.some((a) => a.id === account.id)) return this.clearRetry(account.id);
        const done = provider.installed?.(this.context(account)) ?? true;
        this.installRefused.delete(account.id);
        if (!done && refused) this.installRefused.set(account.id, refused);
        if (!done) return this.retryInstall(account.id);
        this.clearRetry(account.id);
        if (!this.waiting.has(account.id)) void this.changed().catch(() => undefined);
      });
    this.installs.set(account.id, work);
    return work;
  }

  /**
   * Add an account and start its sign-in. Answers once the sign-in has
   * begun; the consent address arrives on the account's view (signInUrl,
   * and signInCode for Microsoft's device login) once its server is up.
   */
  async add(input: AddInput): Promise<AccountView> {
    const provider = this.providers[input.provider];
    if (!provider) throw new Error(`${String(input.provider)} is not a provider KOS connects: google or microsoft`);
    if (!provider.hasClient()) throw new Error(`add the ${provider.name} app registration first: ${provider.clientProblem() ?? "it is missing"}`);
    if (input.provider === "microsoft" && input.kind !== "personal" && input.kind !== "work") throw new Error("say whether this Microsoft account is personal or work or school: kind personal or work");
    const registry = this.registry();
    const label = cleanLabel(input.label) ?? `${provider.name}${registry.accounts.some((a) => a.provider === input.provider) ? ` ${registry.accounts.filter((a) => a.provider === input.provider).length + 1}` : ""}`;
    const account: AccountRecord = {
      id: newAccountId(),
      provider: input.provider,
      kind: input.provider === "microsoft" ? input.kind! : null,
      address: null,
      label,
      color: input.color && isColor(input.color) ? input.color : this.freeColor(registry),
      capabilities: { mail: true, calendar: true, files: true, ...capabilityPatch(input.capabilities) },
      on: true,
      tenant: null,
      admin: null,
      error: null,
      createdAt: this.now(),
      connectedAt: null,
    };
    registry.accounts.push(account);
    this.save(registry);
    await this.signIn(account.id);
    return this.view(this.resolve(account.id), this.registry(), {});
  }

  private freeColor(registry: Registry): AccountColor {
    const used = new Set(registry.accounts.map((a) => a.color));
    return (["blue", "green", "orange", "purple", "red", "teal", "yellow", "gray"] as const).find((c) => !used.has(c)) ?? "gray";
  }

  /**
   * Sign an account in, again or for the first time (reconnect). Its server
   * is taken down for the sign-in, which runs a server of its own. One
   * Google sign-in at a time: they share the callback port.
   */
  async signIn(id: string): Promise<void> {
    const account = this.resolve(id);
    if (this.waiting.has(account.id)) throw new Error(`a sign-in for "${account.label}" is already waiting; cancel it to start over`);
    const provider = this.providerOf(account);
    if (!provider.hasClient()) throw new Error(`add the ${provider.name} app registration first: ${provider.clientProblem() ?? "it is missing"}`);
    if (account.provider === "google" && [...this.waiting.keys()].some((other) => this.registry().accounts.find((a) => a.id === other)?.provider === "google")) {
      throw new Error("another Google sign-in is waiting; finish or cancel it first");
    }
    const places = accountPlaces(this.dir, account.id);
    // A sign-in holding more than read-only is revoked first: Google would hand the old grant back with the new one.
    const held = this.signInOf(account);
    if (held && provider.excess(held.scopes).length) await provider.forget(places, { revoke: true }).catch(() => undefined);
    const before = this.signInOf(account)?.savedAt;
    const wait: Waiting = { attempt: ++this.attempts, controller: new AbortController(), ...(before !== undefined ? { before } : {}) };
    this.waiting.set(account.id, wait);
    this.edit(account.id, (a) => {
      a.error = null;
    });
    try {
      await this.changed();
    } catch (err) {
      await this.endSignIn(account.id, wait.attempt, `the sign-in did not start: ${err instanceof Error ? err.message : String(err)}`);
      throw err;
    }
    void this.openSignIn(account.id, wait, before);
  }

  private current(id: string, attempt: number): boolean {
    return this.waiting.get(id)?.attempt === attempt;
  }

  /** Install if need be, bring the sign-in up, keep the address it gives, and wait for the folder to hold the sign-in. */
  private async openSignIn(id: string, wait: Waiting, before: number | undefined): Promise<void> {
    try {
      const account = this.resolve(id);
      await this.ensureInstalled(account);
      if (!this.current(id, wait.attempt)) return;
      const session = await this.providerOf(account).signIn(this.context(account), wait.controller.signal);
      if (!this.current(id, wait.attempt)) return void (await session.close().catch(() => undefined));
      wait.session = session;
      void session.ended?.then((end) => {
        if (!this.current(id, wait.attempt) || end.ok) return;
        if (end.admin) this.edit(id, (a) => (a.admin = { at: this.now() }));
        void this.endSignIn(id, wait.attempt, end.message);
      });
      const start = await session.start();
      if (!this.current(id, wait.attempt)) return;
      wait.url = start.url;
      if (start.code) wait.code = start.code;
      this.poll(id, wait.attempt, before);
    } catch (err) {
      if (this.current(id, wait.attempt)) await this.endSignIn(id, wait.attempt, `the sign-in did not start: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Look for the sign-in in the account's folder, newer than the one before, until it lands or the wait runs out. */
  private poll(id: string, attempt: number, before: number | undefined): void {
    const started = this.now();
    const tick = (): void => {
      if (!this.current(id, attempt)) return;
      const account = this.registry().accounts.find((a) => a.id === id);
      if (!account) return void this.endSignIn(id, attempt);
      const found = this.signInOf({ ...account, address: account.address });
      const strangers = account.address ? this.providerOf(account).strangers(accountPlaces(this.dir, id), account.address) : [];
      if (strangers.length) return void this.refuse(id, attempt, strangers, `signed in as ${strangers.join(", ")}, not ${account.address}; that sign-in was deleted. Sign in again as ${account.address}.`);
      if (found && found.savedAt !== before) return void this.settle(id, attempt, found);
      if (this.now() - started >= (this.options.waitMs ?? SIGN_IN_WAIT_MS)) return void this.endSignIn(id, attempt, "the sign-in was not finished in the browser in time; start it again");
      this.waiting.get(id)!.timer = setTimeout(tick, this.options.pollMs ?? 1000);
    };
    const wait = this.waiting.get(id);
    if (wait) wait.timer = setTimeout(tick, this.options.pollMs ?? 1000);
  }

  /** A sign-in that is not one KOS keeps: its tokens deleted (never revoked, it may be another account's grant), and the sign-in ended saying why. */
  private async refuse(id: string, attempt: number, addresses: string[], why: string): Promise<void> {
    const account = this.registry().accounts.find((a) => a.id === id);
    if (account) await this.providerOf(account).forget(accountPlaces(this.dir, id), { only: addresses, revoke: false }).catch(() => undefined);
    await this.endSignIn(id, attempt, why);
  }

  /**
   * The sign-in landed: it must be the address pinned (or, the first time,
   * one no other account of the provider holds), read-only, and then it is
   * pinned, its kind and tenant kept, and the account made primary if none is.
   */
  private async settle(id: string, attempt: number, found: SignIn): Promise<void> {
    const registry = this.registry();
    const account = registry.accounts.find((a) => a.id === id);
    if (!account) return void (await this.endSignIn(id, attempt));
    const address = found.address.toLowerCase();
    if (account.address && account.address !== address) return void (await this.refuse(id, attempt, [address], `signed in as ${address}, not ${account.address}; that sign-in was deleted. Sign in again as ${account.address}.`));
    const twin = registry.accounts.find((a) => a.id !== id && a.provider === account.provider && a.address === address);
    if (twin) return void (await this.refuse(id, attempt, [address], `${address} is already connected as "${twin.label}"; that sign-in was deleted`));
    const excess = this.providerOf(account).excess(found.scopes);
    if (excess.length) {
      // Granted more than KOS asked for: nothing of it is kept, and Google's grant is ended.
      await this.providerOf(account).forget(accountPlaces(this.dir, id), { only: [address], revoke: true }).catch(() => undefined);
      return void (await this.endSignIn(id, attempt, `${address} ${tooMuch(account.provider, excess)}; nothing was kept`));
    }
    this.edit(id, (a, r) => {
      a.address = address;
      a.kind = found.kind ?? a.kind;
      if (found.tenant) a.tenant = found.tenant;
      a.admin = null;
      a.error = null;
      a.connectedAt ??= this.now();
      r.primary ??= id;
    });
    this.lapsed.delete(id);
    await this.endSignIn(id, attempt);
  }

  /** End a waiting sign-in, keep why it failed if it did, and bring the servers in line. */
  private async endSignIn(id: string, attempt: number, failure?: string): Promise<void> {
    const wait = this.waiting.get(id);
    if (!wait || wait.attempt !== attempt) return;
    if (failure !== undefined) {
      try {
        this.edit(id, (a) => (a.error = failure));
      } catch {
        // Removed meanwhile.
      }
    }
    await this.stopSignIn(id);
    await this.changed().catch((err: unknown) => console.warn(`[connections] reload after sign-in: ${withoutQueries(err instanceof Error ? err.message : String(err))}`));
  }

  private async stopSignIn(id: string): Promise<void> {
    const wait = this.waiting.get(id);
    if (!wait) return;
    this.waiting.delete(id);
    clearTimeout(wait.timer);
    wait.controller.abort();
    await wait.session?.close().catch(() => undefined);
  }

  /**
   * Finish a waiting sign-in from the address the owner's browser was sent
   * back to, where the browser could not reach the callback (KOS on another
   * machine): checked against this sign-in, then delivered to its server
   * once. The sign-in then lands as any other. One the server refuses ends
   * the sign-in, since its state is spent.
   */
  async finishSignIn(id: string, pasted: unknown): Promise<void> {
    const account = this.resolve(id);
    const wait = this.waiting.get(account.id);
    if (!wait) throw new Error(`no sign-in is waiting for "${account.label}"; start one first`);
    const back = this.providerOf(account).pastedReturn;
    if (!back) throw new Error(`a ${this.providerOf(account).name} sign-in has no return address to paste`);
    if (!wait.url) throw new Error(`"${account.label}"'s sign-in has not given its Google page yet`);
    if (wait.returned) throw new Error("a return address was already sent for this sign-in; if it did not finish, cancel and sign in again");
    const checked = back.check(pasted, wait.url);
    wait.returned = true;
    let why: string | undefined;
    try {
      if (!(await back.deliver(checked, wait.controller.signal))) why = "Google's server for the sign-in did not accept that address (an expired or used code); sign in again";
    } catch (err) {
      why = err instanceof Error ? err.message : String(err);
    }
    if (why === undefined || !this.current(account.id, wait.attempt)) return;
    // The browser may have reached the callback after all (the owner pasted an address that did load): a sign-in that landed is settled, not thrown away.
    const landed = this.signInOf(account);
    if (landed && landed.savedAt !== wait.before) return void this.settle(account.id, wait.attempt, landed);
    await this.endSignIn(account.id, wait.attempt, `the sign-in did not finish: ${why}`);
    throw new Error(why);
  }

  /** Cancel a waiting sign-in. False when none was waiting. */
  async cancelSignIn(id: string): Promise<boolean> {
    const account = this.resolve(id);
    const wait = this.waiting.get(account.id);
    if (!wait) return false;
    await this.endSignIn(account.id, wait.attempt, "the sign-in was cancelled");
    return true;
  }

  /** Rename, recolour, switch capabilities, or switch the account off and on. */
  async update(id: string, patch: AccountPatch): Promise<AccountView> {
    const label = patch.label === undefined ? undefined : cleanLabel(patch.label);
    if (patch.label !== undefined && !label) throw new Error("a label is one line of 1 to 40 characters");
    if (patch.color !== undefined && !isColor(patch.color)) throw new Error(`colour is one of blue, green, orange, purple, red, teal, yellow, gray`);
    if (patch.on !== undefined && typeof patch.on !== "boolean") throw new Error("on is true or false");
    const caps = capabilityPatch(patch.capabilities);
    const account = this.resolve(id);
    this.edit(account.id, (a) => {
      if (label) a.label = label;
      if (patch.color) a.color = patch.color;
      a.capabilities = { ...a.capabilities, ...caps };
      if (patch.on !== undefined) a.on = patch.on;
    });
    await this.changed();
    return this.view(this.resolve(account.id), this.registry(), {});
  }

  async setPrimary(id: string): Promise<void> {
    const account = this.resolve(id);
    this.edit(account.id, (_a, r) => (r.primary = account.id));
    await this.changed();
  }

  /**
   * Remove an account: its server stopped, every sign-in in its folder
   * revoked where the provider can and deleted, and the folder deleted
   * (tokens, install, logs, downloads). The primary passes to the next
   * account. `revoked` is null where the provider has no revoke a public
   * client can call (Microsoft: the owner removes KOS's consent in their
   * account).
   */
  async remove(id: string): Promise<{ id: string; accounts: string[]; revoked: boolean | null }> {
    const account = this.resolve(id);
    await this.stopSignIn(account.id);
    this.clearRetry(account.id);
    const registry = this.registry();
    registry.accounts = registry.accounts.filter((a) => a.id !== account.id);
    if (registry.primary === account.id) registry.primary = registry.accounts[0]?.id ?? null;
    if (registry.legacy === account.id) registry.legacy = null;
    this.save(registry);
    this.jails.delete(account.id);
    const places = accountPlaces(this.dir, account.id);
    let done: { accounts: string[]; revoked: boolean | null } = { accounts: [], revoked: false };
    try {
      await this.changed();
    } finally {
      // Whatever the reload did, the account's tokens are revoked and gone: none is left out of the record.
      done = await this.providerOf(account).forget(places, { revoke: true }).catch(() => ({ accounts: [] as string[], revoked: false }));
      // rm takes a link away rather than following it, at the top and inside.
      if (isAccountId(account.id)) rmSync(places.root, { recursive: true, force: true });
    }
    return { id: account.id, ...done };
  }

  /**
   * A failed install (the network down at a first start) is tried again on
   * its own after a wait, doubled each time to INSTALL_RETRY_MS: nothing
   * else would, since its server's config never changes until it is in.
   */
  private retryInstall(id: string): void {
    const before = this.installRetry.get(id);
    if (before) clearTimeout(before.timer);
    const first = this.options.installRetryMs ?? INSTALL_FIRST_RETRY_MS;
    const wait = before ? Math.min(before.wait * 2, Math.max(first, INSTALL_RETRY_MS)) : first;
    const timer = setTimeout(() => {
      // Due now, however early the timer fires against KOS's clock: the reload it starts installs.
      const due = this.installRetry.get(id);
      if (due) due.at = 0;
      void this.changed().catch(() => undefined);
    }, wait);
    timer.unref?.();
    this.installRetry.set(id, { at: this.now() + wait, wait, timer });
  }

  private clearRetry(id: string): void {
    const retry = this.installRetry.get(id);
    if (retry) clearTimeout(retry.timer);
    this.installRetry.delete(id);
  }

  /** Let go of waiting sign-ins and installs, at shutdown. */
  async close(): Promise<void> {
    this.stopping.abort();
    for (const id of [...this.installRetry.keys()]) this.clearRetry(id);
    for (const id of [...this.waiting.keys()]) await this.stopSignIn(id);
  }
}

/** Why a sign-in holding more than read-only is not used: Google's from the sign-in alone; Microsoft's from everything consented for the app. */
function tooMuch(provider: Provider, excess: readonly string[]): string {
  return provider === "microsoft"
    ? `granted more than read-only (${excess.join(", ")}): Microsoft gives every permission consented for the app, so remove those from the app registration's API permissions in Azure (or the tenant's consent), then reconnect`
    : `granted more than read-only (${excess.join(", ")}); reconnect to sign in for reading alone`;
}

/** Capabilities from a request: only the three known, only booleans. */
export function capabilityPatch(raw: unknown): Partial<Capabilities> {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object") throw new Error("capabilities is an object of mail, calendar and files, each true or false");
  const out: Partial<Capabilities> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(CAPABILITIES as readonly string[]).includes(key) || typeof value !== "boolean") throw new Error("capabilities is an object of mail, calendar and files, each true or false");
    out[key as Capability] = value;
  }
  return out;
}
