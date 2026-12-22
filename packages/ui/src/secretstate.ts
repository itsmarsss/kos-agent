import type { SecretKind, SecretPolicy, SecretSummary, SecretUse, VaultStatus } from "@kos/shared";

/**
 * The Secrets page's one state: the secrets as last read, and what a row,
 * the pane and the page each say of them, from the same functions. Nothing
 * here holds or reads a value; a summary carries none, only its hint.
 */

export type KindFilter = "all" | SecretKind;

/** Each kind in the filter's words, in the order the chips show. */
export const KIND_FILTERS: readonly (readonly [KindFilter, string])[] = [
  ["all", "All"],
  ["login", "Logins"],
  ["card", "Cards"],
  ["apikey", "Keys"],
  ["note", "Notes"],
];

/** Where a secret may be used, each place in a few words: sites, payment boxes, API hosts, Mac apps, and the key KOS itself runs on. */
export function placesOf(use: SecretUse): string[] {
  const bare = (origin: string): string => origin.replace(/^https:\/\//, "");
  return [...(use.harness ? [`KOS: ${use.harness}`] : []), ...use.web.origins.map(bare), ...use.web.frames.map((f) => `${bare(f)}, in a frame`), ...use.http.hosts, ...use.apps];
}

/** Whether KOS may use it anywhere yet: one with no place is kept and never filled. */
export function inUse(secret: Pick<SecretSummary, "use">): boolean {
  return placesOf(secret.use).length > 0;
}

/** Where a secret may be used, as its row says it: the first place and how many more. */
export function whereWords(use: SecretUse): string {
  const places = placesOf(use);
  if (places.length === 0) return "Not in use: say where it goes";
  return places.length === 1 ? places[0]! : `${places[0]} and ${places.length - 1} more`;
}

/** Shown under this filter and these typed words: by kind, then the words in its label or any place. */
export function secretShown(secret: SecretSummary, filter: KindFilter, query: string): boolean {
  if (filter !== "all" && secret.kind !== filter) return false;
  const words = query.trim().toLowerCase();
  if (!words) return true;
  return [secret.label, ...placesOf(secret.use)].some((text) => text.toLowerCase().includes(words));
}

/** How many each filter would show under the typed words. */
export function kindCounts(secrets: readonly SecretSummary[], query: string): Record<KindFilter, number> {
  const counts = Object.fromEntries(KIND_FILTERS.map(([f]) => [f, 0])) as Record<KindFilter, number>;
  for (const s of secrets) {
    if (!secretShown(s, "all", query)) continue;
    counts.all += 1;
    counts[s.kind] += 1;
  }
  return counts;
}

/** The list with one secret as the host now says it is; added at its place by label when it is new. */
export function withSecret(secrets: readonly SecretSummary[], next: SecretSummary): SecretSummary[] {
  const kept = secrets.filter((s) => s.handle !== next.handle);
  const at = kept.findIndex((s) => s.source === next.source && s.label.localeCompare(next.label) > 0);
  const end = at >= 0 ? at : next.source === "vault" ? kept.findIndex((s) => s.source === "env") : -1;
  return end >= 0 ? [...kept.slice(0, end), next, ...kept.slice(end)] : [...kept, next];
}

/** How the vault opens, in words: each way in, the passphrase named as the way back. */
export function unlocksWords(status: VaultStatus): string {
  const macs = (status.devices ?? []).map((d) => d.name);
  if (macs.length) return `At login, by KOS for Mac on ${macs.join(" or ")}; the passphrase is the way back in`;
  return status.slots.includes("passphrase") ? "When you type the passphrase" : "On its own when KOS starts";
}

/** What the scrubber has blanked out of what KOS wrote since it started. */
export function scrubbedWords(scrubbed: number): string {
  return scrubbed === 0 ? "No secret has turned up since KOS started" : `${scrubbed} ${scrubbed === 1 ? "time" : "times"} since KOS started`;
}

/** Whether the owner can open a locked vault from here: it waits for a passphrase, and nothing else is wrong. */
export function opensByPassphrase(status: VaultStatus): boolean {
  return status.state === "locked" && status.slots.includes("passphrase") && !status.problem;
}

/** When KOS asks, from the tightest: a move down this list widens what a secret may do. */
const ASK_ORDER: readonly SecretPolicy["ask"][] = ["always", "turn", "site"];
const ASK_SAID: Record<SecretPolicy["ask"], string> = { always: "asks every time", turn: "asks once per request", site: "asks once per site" };

/** What KOS may do with a secret when it asks, without the sites it remembers. */
export type AskRule = Pick<SecretPolicy, "ask" | "unattended" | "chats">;

/** Each place in a SecretUse, named so two can be compared: a site, a frame, a host, an app, the key KOS runs on. */
function placeSet(use: SecretUse): Set<string> {
  return new Set(placesOf(use));
}

/** The places `next` adds to `before`: what a change would newly allow. */
export function placesAdded(before: SecretUse, next: SecretUse): string[] {
  const had = placeSet(before);
  return placesOf(next).filter((p) => !had.has(p));
}

/** A change of places in words: what may now be used where, what no longer, and how a key is sent. */
export function placeChangeWords(before: SecretUse, next: SecretUse): string {
  const added = placesAdded(before, next);
  const gone = placesAdded(next, before);
  const parts = [...(added.length ? [`may now be used on ${added.join(", ")}`] : []), ...(gone.length ? [`no longer on ${gone.join(", ")}`] : [])];
  if (parts.length === 0 && before.http.as !== next.http.as) parts.push(`sent as ${next.http.as === "basic" ? "basic auth" : "a bearer token"}`);
  return parts.join("; ") || "where it may be used saved";
}

/** Whether a change of when KOS asks lets it do more: unattended, more chats, or a looser ask. */
export function askWidens(before: AskRule, next: AskRule): boolean {
  if (next.unattended && !before.unattended) return true;
  if (ASK_ORDER.indexOf(next.ask) > ASK_ORDER.indexOf(before.ask)) return true;
  if (next.chats === null) return before.chats !== null;
  return before.chats !== null && next.chats.some((c) => !before.chats!.includes(c));
}

/** A change of when KOS asks in words, for its toast and for the question before a widening. */
export function askChangeWords(before: AskRule, next: AskRule): string {
  const parts: string[] = [];
  if (next.unattended !== before.unattended) parts.push(next.unattended ? "may now be used when you're not there" : "only when you're here");
  if (next.ask !== before.ask) parts.push(ASK_SAID[next.ask]);
  if ((next.chats === null) !== (before.chats === null)) parts.push(next.chats === null ? "in every chat" : "only in the chats ticked");
  else if (next.chats && before.chats && next.chats.join() !== before.chats.join()) {
    const n = next.chats.length;
    parts.push(`in ${n} ${n === 1 ? "chat" : "chats"}`);
  }
  return parts.join("; ") || "when KOS asks saved";
}

/** A list with one change's own adds taken back and its own removals put back, onto what it holds now. */
function listUndone(kept: readonly string[], before: readonly string[], after: readonly string[]): string[] {
  const added = new Set(after.filter((x) => !before.includes(x)));
  const removed = before.filter((x) => !after.includes(x) && !kept.includes(x));
  return [...kept.filter((x) => !added.has(x)), ...removed];
}

/** Each of a SecretUse's lists, through `fn`; the rest from `kept`. */
function eachList(kept: SecretUse, fn: (pick: (u: SecretUse) => string[]) => string[]): SecretUse {
  return {
    ...kept,
    web: { origins: fn((u) => u.web.origins), frames: fn((u) => u.web.frames) },
    apps: fn((u) => u.apps),
    http: { ...kept.http, hosts: fn((u) => u.http.hosts) },
  };
}

/** Undoing one change of places onto where it may be used now: that change's places alone, never one changed since. */
export function placesUndone(kept: SecretUse, before: SecretUse, after: SecretUse): SecretUse {
  const out = eachList(kept, (pick) => listUndone(pick(kept), pick(before), pick(after)));
  if (before.http.as !== after.http.as) {
    const { as: _as, ...http } = out.http;
    return { ...out, http: before.http.as ? { ...http, as: before.http.as } : http };
  }
  return out;
}

/** A second change of places while the first waits for Allow: the first's new places kept in it. */
export function placesMerged(waiting: SecretUse, next: SecretUse, before: SecretUse): SecretUse {
  return eachList(next, (pick) => [...new Set([...pick(next), ...pick(waiting).filter((x) => !pick(before).includes(x))])]);
}

const RULE_FIELDS = ["ask", "unattended", "chats"] as const;
const sameField = (a: AskRule, b: AskRule, f: (typeof RULE_FIELDS)[number]): boolean => JSON.stringify(a[f]) === JSON.stringify(b[f]);

/** Undoing one change of when KOS asks: the fields it touched put back, the rest as they are now. */
export function askUndone(kept: AskRule, before: AskRule, after: AskRule): AskRule {
  const out = { ...kept };
  for (const f of RULE_FIELDS) if (!sameField(before, after, f)) Object.assign(out, { [f]: before[f] });
  return out;
}

/** A second change of when KOS asks while the first waits: the first's fields kept where the second left them. */
export function askMerged(waiting: AskRule, next: AskRule, before: AskRule): AskRule {
  const out = { ...next };
  for (const f of RULE_FIELDS) if (!sameField(waiting, before, f) && sameField(next, before, f)) Object.assign(out, { [f]: waiting[f] });
  return out;
}
