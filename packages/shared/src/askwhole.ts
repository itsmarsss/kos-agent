import type { AskBar, AskView } from "./ask.js";
import type { ActionHome } from "./format-action.js";
import { showInvisible } from "./invisible.js";

/** The most its lines hold together, line breaks among them: what a phone's notification shows in full once held open. */
export const ASK_WHOLE_MAX = 180;

/** A value shorter than this may stand in a sentence by chance. */
const TELLING = 3;

/**
 * What a card may hold and still be said in a few lines: these are in the
 * lines, or say nothing of what one yes does. Anything else, a warning, a
 * block, a list of steps or a field added since, is only on the opened card.
 */
const SAID: ReadonlySet<string> = new Set(["title", "place", "said", "risk", "notice", "always", "alwaysTip", "alwaysKeeps", "alwaysNote"] satisfies (keyof AskView)[]);

/**
 * The whole of an ask in a few short lines, for a surface smaller than its
 * card (a row, a notification, a menu): what it does, where, KOS's words for
 * it and why it asks. Such a surface offers Approve only where it draws every
 * one of them uncut; with none, a yes opens the ask. Read from the ask itself,
 * never from which tool it is: each of its arguments has to be in its title or
 * its place, as it stands and by itself, and its card may warn of nothing.
 * An ask KOS bars from keys, or has not judged, is weighed on its card
 * however few its words, but for one it says is plain. `where`, the folder the
 * asking turn is in: not known, a card may name the wrong one.
 */
export function askWhole(view: AskView, args: unknown, barred: AskBar | null | undefined, where: ActionHome | undefined): string[] | undefined {
  if (!where) return undefined;
  if (barred !== null && barred?.plain !== true) return undefined;
  if (Object.entries(view).some(([key, value]) => value !== undefined && !SAID.has(key))) return undefined;
  const given = typeof args === "string" ? parsed(args) : args;
  if (typeof given !== "object" || given === null || Array.isArray(given)) return undefined;
  const { intent, ...act } = given as Record<string, unknown>;
  if (intent !== undefined && !view.said) return undefined;
  const does = [view.title, ...(view.place ? [view.place] : [])];
  if (!says(does.join("\n"), Object.values(act))) return undefined;
  const why = view.notice ?? view.risk;
  const lines = [...does, ...(view.said ? [`KOS says: “${view.said}”`] : []), ...(why ? [why] : [])];
  const text = lines.join("\n");
  return text.length <= ASK_WHOLE_MAX && lines.every((line) => line.trim() !== "" && !/[\t\n\r]|⟨U\+/.test(line) && showInvisible(line) === line) ? lines : undefined;
}

/** Arguments as an ask keeps them, a line of JSON. */
function parsed(args: string): unknown {
  try {
    return JSON.parse(args) as unknown;
  } catch {
    return undefined;
  }
}

/** Whether every value stands in the words, each in a place of its own. A list is its values; anything but words is not said by its value alone. */
function says(words: string, values: unknown[]): boolean {
  const all = values.flatMap((v) => (Array.isArray(v) && v.length ? (v as unknown[]) : [v]));
  if (!all.every((v): v is string => typeof v === "string" && v.length >= TELLING)) return false;
  let left = words;
  // The longest first, so a short one never takes a place inside it.
  for (const value of [...all].sort((a, b) => b.length - a.length)) {
    const at = standing(left, value);
    if (at < 0) return false;
    left = `${left.slice(0, at)}\n${left.slice(at + value.length)}`;
  }
  return true;
}

const WORD = /[\p{L}\p{N}_]/u;

/** Where a value stands in the words and is no part of a longer one; -1 for nowhere. */
function standing(words: string, value: string): number {
  for (let at = words.indexOf(value); at >= 0; at = words.indexOf(value, at + 1)) {
    const before = words[at - 1], after = words[at + value.length];
    if (!(before && WORD.test(before) && WORD.test(value[0]!)) && !(after && WORD.test(after) && WORD.test(value.at(-1)!))) return at;
  }
  return -1;
}
