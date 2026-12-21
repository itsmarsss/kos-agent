import type { SecretKind, SecretSummary, SecretUse, VaultStatus } from "@kos/shared";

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
  ["apikey", "API keys"],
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
