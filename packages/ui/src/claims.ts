import { kindWord, slugWords, surfaceName } from "@kos/shared";

import type { FactRow } from "./api.js";
import { capWords } from "./blobstate.js";

/**
 * What the Memory page knows about a claim, read one way for every place
 * that says it: its row, its pane, the decision block, a turn's recall.
 * Pure, so the rules are tested apart from the page.
 */

/** A claim's id in a list: the store's, else its scope and key (an older payload). */
export function claimId(f: Pick<FactRow, "id" | "key" | "scope">): string {
  return f.id !== undefined ? String(f.id) : `${canonicalScope(f.scope)}/${f.key}`;
}

/**
 * One name for each place a claim can be: a blob's claims are written under
 * either name for it, and a slug passed with its prefix already on it
 * (`project:project:x`, which memory.remember once minted) is the project x.
 */
export function canonicalScope(scope: string | undefined): string {
  return (scope ?? "global").replace(/^agent:/, "project:blob:").replace(/^(?:project:)+/, "project:");
}

/** A claim's key in words: `bakery.hours.weekend` is "Bakery hours weekend". */
export function keyWords(key: string): string {
  return slugWords(key.replace(/\./g, " "));
}

/** A claim's scope, in words. */
export function describeScope(scope: string | undefined): string {
  if (!scope || scope === "global") return "everywhere";
  if (scope.startsWith("project:")) return `project ${scope.slice("project:".length)}`;
  if (scope.startsWith("caller:")) return `the app ${scope.slice("caller:".length)}`;
  return scope;
}

/** Where a claim applies, as the pane and the decision block say it: Everywhere, or the place by its name. */
export function placeWords(scope: string | undefined, names?: ReadonlyMap<string, string>): string {
  const s = canonicalScope(scope);
  if (s === "global") return "Everywhere";
  const blob = /^project:blob:(.+)$/.exec(s);
  if (blob) return `${slugWords(blob[1]!)}, a blob`;
  if (s.startsWith("project:")) {
    const slug = s.slice("project:".length);
    return names?.get(slug) ?? slugWords(slug);
  }
  if (s.startsWith("caller:")) return `The app ${s.slice("caller:".length)}`;
  return names?.get(s) ?? s;
}

/** Who wrote a claim, in words rather than the id the store keeps. */
export function describeSource(source: string | null | undefined): string {
  if (!source) return "Not known";
  if (source === "dashboard") return "You added it on this page";
  if (source === "chat") return "A chat";
  if (source.startsWith("cron:")) return "A schedule";
  if (source.startsWith("caller:")) return `The app ${source.slice("caller:".length)}`;
  if (source.startsWith("project:")) return `The ${slugWords(source.slice("project:".length))} orchestrator`;
  if (source.startsWith("agent:")) return `${slugWords(source.slice("agent:".length))}, a blob`;
  const surface = source.replace(/:owner$/, "");
  return /^[a-z]+$/.test(surface) ? `You, on ${surfaceName(surface)}` : "A chat";
}

/** How far a claim is trusted, in the owner's words: yours, worked out by KOS, from a tool, from outside. */
export interface TrustWords {
  word: string;
  hint: string;
  /** Not the owner's own word: said on its row, in warn. */
  flagged: boolean;
}

const TRUST: Record<string, TrustWords> = {
  owner: { word: "Yours", hint: "You said this", flagged: false },
  agent: { word: "Inferred", hint: "KOS worked this out", flagged: true },
  tool: { word: "From a tool", hint: "A tool produced this", flagged: true },
  external: { word: "From outside", hint: "From outside KOS: read it with care", flagged: true },
};

export function trustOf(trust: string | undefined): TrustWords {
  return TRUST[trust ?? "owner"] ?? { word: slugWords(trust ?? ""), hint: "Not your own word", flagged: true };
}

/** Who said it, for a row's meta: "from you", "from KOS", a chat by its title. */
export function fromWords(f: Pick<FactRow, "trust" | "source">, titles?: ReadonlyMap<string, string>): string {
  const source = f.source ?? null;
  const title = source ? titles?.get(source) : undefined;
  if (title) return `from ${title}`;
  if (f.trust === "external") return source?.startsWith("caller:") ? `from ${source.slice("caller:".length)}` : "from outside";
  if (f.trust === "agent") return "from KOS";
  if (f.trust === "tool") return "from a tool";
  if (source?.startsWith("cron:")) return "from a schedule";
  if (source?.startsWith("agent:")) return `from ${slugWords(source.slice("agent:".length))}`;
  return "from you";
}

/** How often it was put in front of the model; nothing while never. */
export function usedWords(n: number | undefined): string | null {
  if (!n) return null;
  return n === 1 ? "used once" : `used ${n.toLocaleString("en")} times`;
}

/** A subject: what a group of claims is about. */
export interface Subject {
  id: string;
  title: string;
  claims: FactRow[];
}

/** The group a claim with nothing to go by falls in, last. */
export const NO_SUBJECT = "";

/**
 * What a claim is about: its first tag; with none, the project or app it
 * belongs to; else the namespace its key starts with (`bakery.hours`); else
 * none, grouped last.
 */
export function subjectOf(f: Pick<FactRow, "tags" | "scope" | "key">, names?: ReadonlyMap<string, string>): { id: string; title: string } {
  const tag = f.tags?.find((t) => t.trim());
  if (tag) return { id: `tag:${tag.toLowerCase()}`, title: slugWords(tag) };
  const scope = canonicalScope(f.scope);
  if (scope !== "global") return { id: `scope:${scope}`, title: placeWords(scope, names) };
  const dot = f.key.indexOf(".");
  if (dot > 0) {
    const head = f.key.slice(0, dot);
    return { id: `tag:${head.toLowerCase()}`, title: slugWords(head) };
  }
  return { id: NO_SUBJECT, title: "No subject" };
}

/** Pinned first, then the latest. */
function byPinThenNew(a: FactRow, b: FactRow): number {
  return Number(!!b.pinned) - Number(!!a.pinned) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
}

/** Claims by subject: those holding a pinned claim first, then by name, the claims with none last. */
export function groupBySubject(facts: readonly FactRow[], names?: ReadonlyMap<string, string>): Subject[] {
  const by = new Map<string, Subject>();
  for (const f of facts) {
    const { id, title } = subjectOf(f, names);
    const group = by.get(id);
    if (group) group.claims.push(f);
    else by.set(id, { id, title, claims: [f] });
  }
  const groups = [...by.values()];
  for (const g of groups) g.claims.sort(byPinThenNew);
  const pinned = (g: Subject): number => Number(g.claims[0]?.pinned === true);
  return groups.sort((a, b) => Number(a.id === NO_SUBJECT) - Number(b.id === NO_SUBJECT) || pinned(b) - pinned(a) || a.title.localeCompare(b.title));
}

/** The chips over the claims: every claim, the pinned, the preferences, or only what waits on a decision. */
export type ClaimFilter = "all" | "pinned" | "preference" | "decide";

export interface ClaimQuery {
  filter: ClaimFilter;
  /** A tag the claims must carry. */
  tag: string | null;
  words: string;
  /** The claims an address names (a turn's recall); null is every claim. */
  only: ReadonlySet<number> | null;
}

/** Whether a claim passes the filter, the tag, the words and the address. "To decide" shows no claims: its decisions stand alone. */
export function claimShown(f: FactRow, q: ClaimQuery): boolean {
  if (q.only && (f.id === undefined || !q.only.has(f.id))) return false;
  if (q.filter === "decide") return false;
  if (q.filter === "pinned" && !f.pinned) return false;
  if (q.filter === "preference" && f.kind !== "preference") return false;
  if (q.tag && !(f.tags ?? []).includes(q.tag)) return false;
  const words = q.words.trim().toLowerCase();
  if (!words) return true;
  return f.key.toLowerCase().includes(words) || f.value.toLowerCase().includes(words) || (f.tags ?? []).some((t) => t.toLowerCase().includes(words));
}

/** A claim as one line of words cut to `max`: a claim can run to a report, and a toast or a title holds a line. */
export function lineOf(text: string, max = 80): string {
  return capWords(text.replace(/\s+/g, " ").trim(), max);
}

/** Tags as typed, comma separated, each once. */
export function splitTags(text: string): string[] {
  return [...new Set(text.split(",").map((t) => t.trim()).filter(Boolean))];
}

/** Who said a line of the log, by the names the Words table gives: KOS's replies are KOS's. */
export function speaker(role: string): string {
  if (role === "agent" || role === "assistant") return "KOS";
  if (role === "user" || role === "owner") return "You";
  return kindWord(role);
}

/** Words kept before a change, so it reads in place: "order by Friday", not "Friday". */
const DIFF_CONTEXT = 2;

/**
 * What changed between two versions of a claim, by words: the words both
 * share at the head and the tail cut to an ellipsis, a couple kept before
 * the change. Two that share nothing are said whole.
 */
export function wordDiff(was: string, now: string): { was: string; now: string } {
  const a = was.split(/\s+/).filter(Boolean);
  const b = now.split(/\s+/).filter(Boolean);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  if (head === 0 && tail === 0) return { was, now };
  const from = Math.max(0, head - DIFF_CONTEXT);
  const cut = (words: string[]): string => `${from > 0 ? "…" : ""}${words.slice(from, words.length - tail).join(" ")}${tail > 0 ? "…" : ""}`;
  return { was: cut(a), now: cut(b) };
}
