import { checkName, type SecretServer } from "@kos/shared";

import { hasSecretRef, secretsNamed } from "../secrets/inject.js";
import { addressOf } from "../secrets/records.js";
import { MIN_SCANNED } from "../secrets/scrub.js";
import type { SecretMeta, Vault } from "../secrets/vault.js";
import type { McpServerConfig } from "./mcp.js";
import { isKeyName } from "./mcpmask.js";

/**
 * A server's token on its way in: taken out of the entry before it is
 * written, kept in the vault bound to that server at its address, and named
 * in the entry by reference. No vault open, no token: it goes to no file.
 */

type Servers = Record<string, McpServerConfig>;

/** A token given while the vault cannot keep one: the door says so, and offers to open or make it. */
export class VaultShut extends Error {
  constructor(readonly state: "absent" | "locked") {
    super(state === "locked" ? "The vault is locked. Unlock it to keep the token." : "There is no vault to keep the token in. Set one up first.");
    this.name = "VaultShut";
  }
}

/** A token that cannot be used as one, said without repeating it. */
export class BadToken extends Error {}

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const isAuthorization = (header: string): boolean => header.toLowerCase() === "authorization";

/** A server's entry with `token` as its header: Bearer in Authorization, alone in any other. Still in the clear: for `keepTokens` alone. */
export function withToken(server: McpServerConfig, token: string, header = "Authorization"): McpServerConfig {
  if (!server.url) throw new BadToken("Only a server at an address takes a token.");
  if (!HEADER_NAME.test(header)) throw new BadToken("That is not a header's name.");
  const bare = isAuthorization(header) ? token.trim().replace(/^bearer\s+/i, "") : token.trim();
  // The header its token was in gives way, as does this one in another case.
  const gone = [header.toLowerCase(), tokenOf(server)?.header.toLowerCase()];
  const others = Object.entries(server.headers ?? {}).filter(([name]) => !gone.includes(name.toLowerCase()));
  return { ...server, headers: { ...Object.fromEntries(others), [header]: isAuthorization(header) ? `Bearer ${bare}` : bare } };
}

/** The one header a server's token goes in, and the secret it names; undefined for a server without one. */
export function tokenOf(server: McpServerConfig): { header: string; secret: string } | undefined {
  for (const [header, value] of Object.entries(server.headers ?? {})) {
    const [secret] = secretsNamed(value);
    if (secret) return { header, secret };
  }
  return undefined;
}

/** The vault's secrets an entry names that are this server's alone: no other server, site, host, app or harness key has them. */
export function ownSecrets(vault: Vault, name: string, server: McpServerConfig | undefined): SecretMeta[] {
  if (!server) return [];
  return secretsNamed([server.env, server.headers, server.url]).flatMap((secret) => {
    const meta = vault.get(secret.split(".")[0]!);
    if (!meta) return [];
    const { use } = meta;
    const elsewhere = use.http.hosts.length + use.web.origins.length + use.web.frames.length + use.apps.length > 0 || use.harness !== undefined;
    return !elsewhere && use.mcp?.servers.length === 1 && use.mcp.servers[0]!.name === name.toLowerCase() ? [meta] : [];
  });
}

/** A label no other secret has: the server's name, numbered when it is taken. */
function labelFor(vault: Vault, name: string): string {
  const taken = vault.list().map((m) => m.label);
  const base = `${name.slice(0, 60)} token`;
  let label = base;
  for (let n = 2; checkName(label, { noun: "secret", taken })?.problem === "taken"; n++) label = `${base} ${n}`;
  return label;
}

/** The header, its scheme (`Bearer `, `Basic `) kept in the entry and the rest given to the vault. */
function split(header: string, value: string): { scheme: string; token: string } {
  const scheme = isAuthorization(header) ? (/^([A-Za-z][\w-]*)\s+(?=\S)/.exec(value)?.[1] ?? "") : "";
  const token = value.slice(scheme.length).trim();
  if (token.length < MIN_SCANNED) throw new BadToken(`A token is at least ${MIN_SCANNED} characters.`);
  if (!/^[\x20-\x7e]+$/.test(token)) throw new BadToken("That token has characters a header cannot carry.");
  return { scheme: scheme ? `${scheme} ` : "", token };
}

export interface KeptTokens {
  /** The entries with a reference where each token was. */
  servers: Servers;
  /** The secrets written, new or changed, for the audit log. */
  handles: string[];
  /** Takes back the secrets made and puts back those changed, for a write that failed after. */
  undo: () => void;
}

/**
 * `servers` with every key written out in a header kept in the vault
 * instead: a header named like one (Authorization, X-API-Key), or `typed`,
 * which the owner said is one. A value too short to be a key, in a header
 * that only sounds like one's (X-Auth-Mode), stays as written. The secret the server had before, when it
 * was that server's alone (`before`, the file's entries), takes the new
 * value rather than a second being made.
 */
export function keepTokens(vault: Vault | undefined, servers: Servers, before: Servers, typed?: string): KeptTokens {
  const secret = (header: string, value: string): boolean => value.trim() !== "" && !hasSecretRef(value) && (header === typed || isAuthorization(header) || (isKeyName(header) && value.trim().length >= MIN_SCANNED));
  const found = Object.entries(servers).flatMap(([name, server]) => (server.url ? Object.entries(server.headers ?? {}).filter(([header, value]) => secret(header, value)).map(([header, value]) => ({ name, header, ...split(header, value) })) : []));
  const back: (() => void)[] = [];
  const undo = (): void => {
    for (const step of back.splice(0).reverse()) step();
  };
  if (found.length === 0) return { servers, handles: [], undo };
  const state = vault?.status().state ?? "absent";
  if (!vault || state !== "ready") throw new VaultShut(state === "locked" ? "locked" : "absent");
  const handles: string[] = [];
  const out: Servers = Object.fromEntries(Object.entries(servers).map(([name, server]) => [name, server.headers ? { ...server, headers: { ...server.headers } } : server]));
  try {
    for (const { name, header, scheme, token } of found) {
      const at = addressOf(out[name]!.url!);
      if (!at) throw new BadToken(`${name} has no http address.`);
      const use = { mcp: { servers: [{ name, at }] satisfies SecretServer[] } };
      const own = ownSecrets(vault, name, before[name]).find((m) => m.kind === "apikey" && !handles.includes(m.handle));
      const old = own && vault.reveal(own.handle, "token");
      const was = own && typeof old === "string" ? { values: { token: old }, use: own.use } : undefined;
      const handle = own ? vault.update(own.handle, { values: { token }, use }).handle : vault.add({ label: labelFor(vault, name), kind: "apikey", values: { token }, use });
      back.push(was ? () => void vault.update(handle, was) : () => vault.remove(handle));
      handles.push(handle);
      out[name]!.headers![header] = `${scheme}{{secret:${handle}}}`;
    }
  } catch (err) {
    undo();
    throw err;
  }
  return { servers: out, handles, undo };
}
