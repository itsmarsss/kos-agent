import { randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { googlePlaces, placesAt, readAccount, readSettingsFile, type GooglePlaces } from "../google/account.js";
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

const ID = /^acc_[0-9a-f]{10}$/;

export function isAccountId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value);
}

export function newAccountId(): string {
  return `acc_${randomBytes(5).toString("hex")}`;
}

/** An account's folders. Throws for anything but an account id, so no path is ever made from other words. */
export function accountPlaces(dir: string, id: string): GooglePlaces {
  if (!isAccountId(id)) throw new Error(`${id} is not an account id`);
  return placesAt(join(dir, id));
}

export const EMPTY_REGISTRY: Registry = { version: 1, accounts: [], primary: null, legacy: null };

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
    admin: admin && typeof admin.url === "string" && typeof admin.at === "number" ? { url: admin.url, at: admin.at } : null,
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
  return { version: 1, accounts: unique, primary, legacy };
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

export function readRegistry(dir: string): Registry {
  try {
    return parseRegistry(JSON.parse(readNoFollow(registryFile(dir))));
  } catch {
    return structuredClone(EMPTY_REGISTRY);
  }
}

/** Written whole and renamed over the old one: a link left in its place is replaced, never followed. */
export function writeRegistry(dir: string, registry: Registry): void {
  const file = registryFile(dir);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const next = `${file}.${process.pid}.tmp`;
  rmSync(next, { force: true });
  writeFileSync(next, `${JSON.stringify(registry, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  renameSync(next, file);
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

/**
 * The single Google sign-in of an older KOS, made the first account: its
 * folder (tokens, uv cache, logs) moved whole to the account's own, so the
 * owner does not sign in again, its switch carried over, and the account
 * made primary. Runs once, while the record has no accounts and the old
 * folder holds the owner's pinned address signed in. A move that fails
 * leaves everything where it was, to be tried at the next start.
 */
export function migrateLegacyGoogle(dir: string, legacy: GooglePlaces = googlePlaces(), now: number = Date.now()): Migrated | undefined {
  const registry = readRegistry(dir);
  if (registry.accounts.length || registry.legacy) return undefined;
  const settings = readSettingsFile(legacy);
  const email = typeof settings.email === "string" ? settings.email.trim().toLowerCase() : "";
  if (!email || !existsSync(legacy.root)) return undefined;
  const signIn = readAccount(legacy, email);
  if (!signIn) return undefined;
  let st;
  try {
    st = lstatSync(legacy.root);
  } catch {
    return undefined;
  }
  if (!st.isDirectory()) return undefined;
  const id = newAccountId();
  const target = accountPlaces(dir, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  renameSync(legacy.root, target.root);
  const account: AccountRecord = {
    id,
    provider: "google",
    kind: googleKind(email),
    address: email,
    label: "Google",
    color: "blue",
    capabilities: { mail: true, calendar: true, files: true },
    on: settings.on !== false,
    tenant: null,
    admin: null,
    error: null,
    createdAt: now,
    connectedAt: Math.round(signIn.savedAt),
  };
  writeRegistry(dir, { version: 1, accounts: [account], primary: id, legacy: id });
  // The old switches are the record's now; the file goes so nothing reads it as current.
  rmSync(legacy.settings, { force: true });
  return { account, from: legacy.root };
}
