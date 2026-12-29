import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * A ratchet: the violations there are today, written down, and a check that
 * passes on those and on nothing else. A new one fails; one that has gone
 * fails too until the list is written again, so the list never says more
 * than is true and can only get shorter (docs/phone-checks.md).
 */

/** Each violation, to how many times it is found. */
export type Counts = Record<string, number>;

export interface Verdict {
  /** Found and not recorded, or found more often than recorded. */
  added: string[];
  /** Recorded and no longer found, or found less often. */
  gone: string[];
}

export function compare(recorded: Counts, found: Counts): Verdict {
  const added: string[] = [], gone: string[] = [];
  for (const [key, n] of Object.entries(found)) {
    const had = recorded[key] ?? 0;
    if (n > had) added.push(had ? `${key} (${had} recorded, ${n} found)` : key);
  }
  for (const [key, had] of Object.entries(recorded)) {
    const n = found[key] ?? 0;
    if (n < had) gone.push(n ? `${key} (${had} recorded, ${n} found)` : key);
  }
  return { added: added.sort(), gone: gone.sort() };
}

/** What may be written when the list may only shrink: nothing that was not recorded, and none more often. */
export function shrunk(recorded: Counts, found: Counts): Counts {
  const out: Counts = {};
  for (const key of Object.keys(found).sort()) {
    const n = Math.min(found[key] ?? 0, recorded[key] ?? 0);
    if (n > 0) out[key] = n;
  }
  return out;
}

export const counted = (keys: string[]): Counts => {
  const out: Counts = {};
  for (const key of [...keys].sort()) out[key] = (out[key] ?? 0) + 1;
  return out;
};

/**
 * How this run treats a check's list, from PHONE_BASELINE: unset, it is
 * checked; "shrink" writes it with what has gone taken out and still fails on
 * what is new; "reset:alignment" (or a few, by commas) writes whatever is
 * found for the checks it names and for no other. There is no word for all of
 * them: what is accepted is named.
 */
export type Mode = "check" | "shrink" | "reset";

export function modeOf(check: string, known: readonly string[], asked = process.env.PHONE_BASELINE ?? ""): Mode {
  if (asked === "" || asked === "shrink") return asked || "check";
  const named = asked.startsWith("reset:") ? asked.slice("reset:".length).split(",") : [];
  if (!named.length || named.some((n) => !known.includes(n))) throw new Error(`PHONE_BASELINE is "shrink" or "reset:" and checks by name: ${known.join(", ")}`);
  return named.includes(check) ? "reset" : "check";
}

/** Whose Chrome made the baseline and whose is here: another one draws what no change of ours did. */
export function madeBy(made: string | undefined, here: string): string {
  if (made === here) return `The baseline was made by ${made}, as this run is.`;
  return `The baseline was made by ${made ?? "a Chrome it does not name"} and this run is ${here}: what differs may be the browser's. If this change did not touch it, make the baseline again (docs/phone-checks.md).`;
}

export function readJson<T>(file: string, otherwise: T): T {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : otherwise;
}

export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

const listed = (what: string, keys: string[]): string => `${keys.length} ${what}:\n${keys.map((k) => `  ${k}`).join("\n")}`;

/**
 * The one judgement every phone check ends in. Returns what to write (when
 * this run writes) and the reason it fails, if it does.
 */
export function judge(name: string, recorded: Counts, found: Counts, how: Mode): { write?: Counts; failure?: string } {
  if (how === "reset") return { write: found };
  const { added, gone } = compare(recorded, found);
  const fresh = added.length ? `${name}: ${listed("new, not in the baseline (fix them; the list only shrinks)", added)}` : undefined;
  if (how === "shrink") return { write: shrunk(recorded, found), ...(fresh ? { failure: fresh } : {}) };
  const stale = gone.length ? `${name}: ${listed("recorded and no longer found. Take these lines out of the baseline (docs/phone-checks.md), so it stays honest", gone)}` : undefined;
  const failure = [fresh, stale].filter(Boolean).join("\n\n");
  return failure ? { failure } : {};
}
