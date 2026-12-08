import { randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { googleDir, legacySettingsFile, placesAt, readAccount, readLegacySettings, type ServerPlaces } from "../google/account.js";
import { ACCOUNT_COLORS, CAPABILITIES, PROVIDERS, type AccountColor, type AccountKind, type AccountRecord, type Capabilities, type Provider, type Registry } from "./types.js";

/**
 * Where the owner's accounts are kept, and the record of them.
 *
 * Each account has a folder of its own, `~/.kos/connections/<id>`, laid out
 * as Google's always was (credentials, home, logs, attachments, tmp): its
 * server's tokens, cache and logs, written by that server alone. The record
 * of every account (label, colour, switches, the primary) is KOS's, kept
 * beside the folder in `connections.json`, out of every server's reach and
 * out of sql's. No token is ever in the record.
 */

/** `~/.kos/connections`, or KOS_CONNECTIONS_DIR, which the jail denies as it does ~/.kos. */
export function connectionsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.KOS_CONNECTIONS_DIR?.trim() || join(homedir(), ".kos", "connections");
}

/** The record of accounts: beside the folder, never in it. */
export function registryFile(dir: string): string {
  return `${dir}.json`;
}

/** The record's last good copy, written with it every time. */
export function backupFile(dir: string): string {
  return `${registryFile(dir)}.bak`;
}

const ID = /^acc_[0-9a-f]{10}$/;

export function isAccountId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

export function newAccountId(): string {
  return `acc_${randomBytes(5).toString("hex")}`;
}

/** An account's folders. Throws for anything but an account id, so no path is ever made from other words. */
export function accountPlaces(dir: string, id: string): ServerPlaces {
  if (!isAccountId(id)) throw new Error(`${id} is not an account id`);
  return placesAt(join(dir, id));
}

export const EMPTY_REGISTRY: Registry = { version: 1, accounts: [], primary: null, legacy: null, pending: null };

const LABEL_MAX = 40;

/** A label as kept: one line, trimmed, at most 40 characters; undefined when nothing is left. */
export function cleanLabel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const one = value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim();
  return one ? Array.from(one).slice(0, LABEL_MAX).join("") : undefined;
}

export function isColor(value: unknown): value is AccountColor {
  return typeof value === "string" && (ACCOUNT_COLORS as readonly string[]).includes(value);
}

const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);

function capabilitiesOf(raw: unknown): Capabilities {
  const v = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(CAPABILITIES.map((c) => [c, bool(v[c], true)])) as Capabilities;
}

/** One stored account, every field checked; undefined for one that cannot be read (left out, never guessed). */
function recordOf(raw: unknown): AccountRecord | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const v = raw as Record<string, unknown>;
  if (!isAccountId(v.id) || !(PROVIDERS as readonly unknown[]).includes(v.provider)) return undefined;
  const kind: AccountKind | null = v.kind === "personal" || v.kind === "work" ? v.kind : null;
  const admin = v.admin && typeof v.admin === "object" ? (v.admin as Record<string, unknown>) : undefined;
  return {
    id: v.id,
    provider: v.provider as Provider,
    kind,
    address: typeof v.address === "string" && v.address.includes("@") ? v.address.toLowerCase() : null,
    label: cleanLabel(v.label) ?? (v.provider === "google" ? "Google" : "Microsoft"),
    color: isColor(v.color) ? v.color : "blue",
    capabilities: capabilitiesOf(v.capabilities),
    on: bool(v.on, true),
    tenant: typeof v.tenant === "string" && v.tenant ? v.tenant : null,
    // An older record's kept address is dropped as it is read.
    admin: admin && typeof admin.at === "number" ? { at: admin.at } : null,
    error: typeof v.error === "string" && v.error ? v.error : null,
    createdAt: typeof v.createdAt === "number" ? v.createdAt : 0,
    connectedAt: typeof v.connectedAt === "number" ? v.connectedAt : null,
  };
}

export function parseRegistry(raw: unknown): Registry {
  if (!raw || typeof raw !== "object") return structuredClone(EMPTY_REGISTRY);
  const v = raw as Record<string, unknown>;
  const accounts = (Array.isArray(v.accounts) ? v.accounts : []).map(recordOf).filter((a): a is AccountRecord => a !== undefined);
  const unique = accounts.filter((a, i) => accounts.findIndex((b) => b.id === a.id) === i);
  const primary = isAccountId(v.primary) && unique.some((a) => a.id === v.primary) ? v.primary : null;
  const legacy = isAccountId(v.legacy) ? v.legacy : null;
  const p = v.pending && typeof v.pending === "object" ? (v.pending as Record<string, unknown>) : undefined;
  const pending = p && isAccountId(p.id) && typeof p.from === "string" && p.from ? { id: p.id, from: p.from } : null;
  return { version: 1, accounts: unique, primary, legacy, pending };
}

/** A file's text, read only when it is a regular file reached without following a link. */
function readNoFollow(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${path} is not a file`);
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

/** A record file read whole: throws for one that is not there, not a file, or not a record. */
function readFile(path: string): Registry {
  const raw = JSON.parse(readNoFollow(path)) as unknown;
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as Record<string, unknown>).accounts)) throw new Error("it is not a record of accounts");
  return parseRegistry(raw);
}

const missing = (err: unknown): boolean => (err as NodeJS.ErrnoException | undefined)?.code === "ENOENT";

export interface RegistryRead {
  registry: Registry;
  /** Why the record could not be read: nothing is saved, and no account's data deleted, while it stands. */
  problem?: string;
}

/**
 * The record. None yet is an empty one. One that cannot be read (cut
 * short, not a record, a folder in its place, gone while its backup is
 * there) is shown from its backup with a problem, never taken for empty:
 * a save over it would lose every account.
 */
export function loadRegistry(dir: string): RegistryRead {
  const file = registryFile(dir);
  try {
    return { registry: readFile(file) };
  } catch (err) {
    let backup: Registry | undefined;
    try {
      backup = readFile(backupFile(dir));
    } catch (bad) {
      if (missing(err) && missing(bad)) return { registry: structuredClone(EMPTY_REGISTRY) };
    }
    const why = missing(err) ? "is missing while its backup is there" : `cannot be read (${err instanceof Error ? err.message : String(err)})`;
    return {
      registry: backup ?? structuredClone(EMPTY_REGISTRY),
      problem: `${file} ${why}; ${backup ? `accounts are shown from ${backupFile(dir)}` : "there is no backup"}, and nothing is saved until the file is fixed or moved aside`,
    };
  }
}

export function readRegistry(dir: string): Registry {
  return loadRegistry(dir).registry;
}

/** One file written whole and renamed over the old: a link left in its place is replaced, never followed. */
function writeWhole(file: string, text: string): void {
  const next = `${file}.${process.pid}.tmp`;
  rmSync(next, { force: true });
  writeFileSync(next, text, { mode: 0o600, flag: "wx" });
  renameSync(next, file);
}

/** Save the record, then its backup, each written whole. Refused while the record on disk cannot be read. */
export function writeRegistry(dir: string, registry: Registry): void {
  const { problem } = loadRegistry(dir);
  if (problem) throw new Error(problem);
  const file = registryFile(dir);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const text = `${JSON.stringify(registry, null, 2)}\n`;
  writeWhole(file, text);
  writeWhole(backupFile(dir), text);
}

/** A Google address that is a personal account's; anything else is a Workspace domain's. */
export function googleKind(address: string): AccountKind {
  return /@(gmail|googlemail)\.com$/i.test(address) ? "personal" : "work";
}

export interface Migrated {
  account: AccountRecord;
  /** The folder it was in before. */
  from: string;
}

/** What a migration does to the disk, replaceable so a test can fail each step. */
export interface MigrationSteps {
  write: (dir: string, registry: Registry) => void;
  rename: (from: string, to: string) => void;
}

const STEPS: MigrationSteps = { write: writeRegistry, rename: renameSync };

/** uv's caches and environments under a server's home: their links and pyvenv.cfg name the folder they were made in, so a moved one is rebuilt. */
const UV_DIRS = [join(".cache", "uv"), join(".local", "share", "uv")];

function legacyAccount(id: string, email: string, on: boolean, savedAt: number, now: number): AccountRecord {
  return {
    id,
    provider: "google",
    kind: googleKind(email),
    address: email,
    label: "Google",
    color: "blue",
    capabilities: { mail: true, calendar: true, files: true },
    on,
    tenant: null,
    admin: null,
    error: null,
    createdAt: now,
    connectedAt: Math.round(savedAt),
  };
}

/** The address an older KOS pinned for its Google sign-in, from its switches beside the folder. */
function pinnedAddress(root: string): string {
  const email = readLegacySettings(root).email;
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

/**
 * The single Google sign-in of an older KOS, made the first account: its
 * folder (tokens, logs) moved whole to the account's own, so the owner does
 * not sign in again, its switch carried over, and the account made primary.
 * uv's environments, which name the old folder, are deleted for the
 * account's install to rebuild.
 *
 * Crash-safe. The record is written first with the move pending, then the
 * folder is moved, then the record finalised; a step that fails undoes the
 * ones before it. A start that finds a move pending finishes it (the folder
 * moved) or takes it back (the folder not moved); one cut off after the
 * final record finishes the move (the older switches still there, the
 * folder gone), so the install rebuilds uv's environments; one that finds an
 * account's folder holding the pinned address with no account in the
 * record (a record lost) adopts it. A record that cannot be read moves
 * nothing.
 */
export function migrateLegacyGoogle(dir: string, legacyRoot: string = googleDir(), now: number = Date.now(), steps: MigrationSteps = STEPS): Migrated | undefined {
  const { registry, problem } = loadRegistry(dir);
  if (problem) return undefined;
  const email = pinnedAddress(legacyRoot);
  if (registry.pending) return settlePending(dir, registry, registry.pending, legacyRoot, now, steps);
  // A start cut off after the final record but before the move was finished: the older switches still beside a folder that has gone.
  const unfinished = registry.legacy ? registry.accounts.find((a) => a.id === registry.legacy) : undefined;
  if (unfinished && existsSync(legacySettingsFile(legacyRoot)) && !existsSync(legacyRoot) && existsSync(accountPlaces(dir, unfinished.id).root)) {
    finish(legacyRoot, accountPlaces(dir, unfinished.id));
    return { account: unfinished, from: legacyRoot };
  }
  if (email && !registry.accounts.some((a) => a.provider === "google" && a.address === email)) {
    const adopted = adoptOrphan(dir, registry, legacyRoot, email, now, steps);
    if (adopted) return adopted;
  }
  if (registry.accounts.length || registry.legacy || !email || !existsSync(legacyRoot)) return undefined;
  const signIn = readAccount(placesAt(legacyRoot), email);
  if (!signIn) return undefined;
  let st;
  try {
    st = lstatSync(legacyRoot);
  } catch {
    return undefined;
  }
  if (!st.isDirectory()) return undefined;
  const id = newAccountId();
  const target = accountPlaces(dir, id);
  const account = legacyAccount(id, email, readLegacySettings(legacyRoot).on !== false, signIn.savedAt, now);
  const done: Registry = { version: 1, accounts: [account], primary: id, legacy: id, pending: null };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // 1. The move, recorded before it is made.
  steps.write(dir, { ...done, pending: { id, from: legacyRoot } });
  // 2. The folder moved; a failure takes the record back.
  try {
    steps.rename(legacyRoot, target.root);
  } catch (err) {
    undo(() => steps.write(dir, registry));
    throw err;
  }
  // 3. The record final; a failure moves the folder back and takes the record back.
  try {
    steps.write(dir, done);
  } catch (err) {
    undo(() => steps.rename(target.root, legacyRoot));
    undo(() => steps.write(dir, registry));
    throw err;
  }
  finish(legacyRoot, target);
  return { account, from: legacyRoot };
}

function undo(step: () => void): void {
  try {
    step();
  } catch {
    // Left for the next start, which reads the pending move and settles it.
  }
}

/** The older switches go so nothing reads them as current, and uv's environments go for the install to rebuild where they now are. */
function finish(legacyRoot: string, target: ServerPlaces): void {
  // The environments first: the switches left behind are what marks a move unfinished, so a crash between the two finishes it again.
  for (const sub of UV_DIRS) rmSync(join(target.home, sub), { recursive: true, force: true });
  rmSync(legacySettingsFile(legacyRoot), { force: true });
}

/** A move a start left pending: finished when the folder moved, taken back when it did not, left alone (and said) when both or neither are there. */
function settlePending(dir: string, registry: Registry, pending: { id: string; from: string }, legacyRoot: string, now: number, steps: MigrationSteps): Migrated | undefined {
  const target = accountPlaces(dir, pending.id);
  const moved = existsSync(target.root);
  const left = existsSync(pending.from);
  const account = registry.accounts.find((a) => a.id === pending.id);
  if (moved && !left && account) {
    steps.write(dir, { ...registry, pending: null });
    finish(pending.from, target);
    return { account, from: pending.from };
  }
  if (left && !moved) {
    const back: Registry = { ...registry, accounts: registry.accounts.filter((a) => a.id !== pending.id), pending: null };
    if (back.primary === pending.id) back.primary = null;
    if (back.legacy === pending.id) back.legacy = null;
    steps.write(dir, back);
    return migrateLegacyGoogle(dir, legacyRoot, now, steps);
  }
  console.warn(`[connections] a Google migration to ${target.root} was left pending and ${moved ? "both folders are" : "neither folder is"} there; nothing is moved`);
  return undefined;
}

/** An account's folder holding the older KOS's pinned address, with no account for it in the record: adopted as that account. */
function adoptOrphan(dir: string, registry: Registry, legacyRoot: string, email: string, now: number, steps: MigrationSteps): Migrated | undefined {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return undefined;
  }
  const id = names.find((n) => isAccountId(n) && !registry.accounts.some((a) => a.id === n) && readAccount(accountPlaces(dir, n), email) !== undefined);
  if (!id) return undefined;
  const signIn = readAccount(accountPlaces(dir, id), email)!;
  const account = legacyAccount(id, email, readLegacySettings(legacyRoot).on !== false, signIn.savedAt, now);
  steps.write(dir, { ...registry, accounts: [...registry.accounts, account], primary: registry.primary ?? id, legacy: registry.legacy ?? id, pending: null });
  finish(legacyRoot, accountPlaces(dir, id));
  return { account, from: legacyRoot };
}
