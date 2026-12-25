import type { Caller } from "./callers.js";
import { mayRead } from "./callers.js";
import { callerScope, GLOBAL_SCOPE, normalizeKey, TAG_LONGEST, TAGS_MOST, tagOk, type Fact, type FactsStore } from "./facts.js";

/**
 * What a caller reads and keeps of KOS's memory, within its grant: its own
 * scope freely, the owner's global claims by the tags it was granted, and
 * global writes only when the grant says so. One place for the caller
 * routes and the MCP endpoint, so both hold a caller to the same reach.
 */

export interface CallerMemoryDeps {
  facts: FactsStore;
  ownerId: string;
}

/** A refused write, with the status the routes answer it by. */
export class CallerMemoryRefusal extends Error {
  constructor(message: string, readonly status: 400 | 403) {
    super(message);
  }
}

/** Whether a claim is the caller's to see: its own scope, or global under a tag it was granted. */
export function visibleTo(caller: Caller, claim: Fact): boolean {
  return claim.scope === callerScope(caller.name) || (claim.scope === GLOBAL_SCOPE && mayRead(caller, claim.tags));
}

/**
 * A name as the app gave it, as KOS keeps keys, so the model finds what an
 * app wrote; the name as given too, for a claim kept before keys were
 * normalised, so the app still finds its own.
 */
export function namesOf(raw: string): string[] {
  return [...new Set([normalizeKey(raw), raw.trim()].filter((k): k is string => Boolean(k)))];
}

/**
 * Tags as the owner gives them, each a short word or phrase; why not, when
 * they are not. A tag the claim carries already (written before these rules)
 * passes as it is, so a claim stays editable.
 */
export function tagsOf(raw: unknown[], had: readonly string[]): string[] | string {
  const tags = [...new Set(raw.filter((t): t is string => typeof t === "string").map((t) => t.trim()).filter(Boolean))];
  if (tags.length > Math.max(TAGS_MOST, had.length)) return `at most ${TAGS_MOST} tags`;
  const bad = tags.find((t) => !had.includes(t) && !tagOk(t));
  return bad === undefined ? tags : `a tag is letters, numbers, spaces, dots, dashes and underscores, at most ${TAG_LONGEST} long`;
}

/** The claims a caller may see, matching `query` when one is given. */
export function callerRecall(deps: CallerMemoryDeps, caller: Caller, query: string, limit: number): Fact[] {
  const scopes = [GLOBAL_SCOPE, callerScope(caller.name)];
  const found = query ? deps.facts.search(deps.ownerId, query, 200, { scopes }) : deps.facts.all(deps.ownerId, scopes);
  return found.filter((f) => visibleTo(caller, f)).slice(0, limit);
}

/** One claim the caller may see, by name: its own scope under either spelling first, then global as far as the grant reads. */
export function callerClaim(deps: CallerMemoryDeps, caller: Caller, raw: string): Fact | undefined {
  const names = namesOf(raw);
  const mine = callerScope(caller.name);
  return [...names.map((k) => deps.facts.get(deps.ownerId, k, mine)), ...names.map((k) => deps.facts.get(deps.ownerId, k, GLOBAL_SCOPE))].find((c): c is Fact => c !== undefined && visibleTo(caller, c));
}

/**
 * Keep a claim for a caller: in its own scope, or global when it asks and
 * its grant allows. Always as outside text (trust "external"), under the
 * caller's name as its source. A global write adds, and changes what this
 * caller added: a claim anyone else wrote, the owner above all, is never
 * replaced by it.
 */
export function callerRemember(deps: CallerMemoryDeps, caller: Caller, body: { key?: unknown; value?: unknown; scope?: unknown; kind?: unknown; tags?: unknown }): Fact {
  const raw = typeof body.key === "string" ? body.key : "";
  const value = typeof body.value === "string" ? body.value : "";
  const wantsGlobal = body.scope === "global";
  const scope = wantsGlobal ? GLOBAL_SCOPE : callerScope(caller.name);
  // A claim it kept under its own spelling stays there; a new one is named as every writer names keys.
  const key = namesOf(raw).reverse().find((k) => deps.facts.get(deps.ownerId, k, scope)) ?? normalizeKey(raw);
  if (!key || value === "") throw new CallerMemoryRefusal("a key with letters or numbers, and a value, required", 400);
  if (wantsGlobal && !caller.writeGlobal) throw new CallerMemoryRefusal("this caller may not write global memory", 403);
  const had = deps.facts.get(deps.ownerId, key, scope);
  if (had && had.source !== `caller:${caller.name}`) throw new CallerMemoryRefusal(`${key} is a claim this caller did not write, so it is not its to replace`, 403);
  const tags = Array.isArray(body.tags) ? tagsOf(body.tags as unknown[], had?.tags ?? []) : undefined;
  if (typeof tags === "string") throw new CallerMemoryRefusal(tags, 400);
  return deps.facts.upsert(
    deps.ownerId,
    { key, value, kind: body.kind === "preference" ? "preference" : "fact", scope, trust: "external", ...(tags ? { tags } : {}) },
    `caller:${caller.name}`,
  );
}
