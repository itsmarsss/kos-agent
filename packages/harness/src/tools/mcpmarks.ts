import { named } from "./mcp.js";

/**
 * What KOS keeps of an approved server's tools, each by its hash: the safe
 * ones as marked or first seen so (`safe`), and those it listed last, or,
 * while one is off, as that began (`listed`). `fresh` names those that came
 * while one was off, which ask until the owner sets them. `full`: there were
 * too many to keep, so no more is taken from what the server lists, and what
 * is in neither map asks, until the owner starts the marks over or removes
 * the server. `off`: a tool of it was off as this was last kept.
 */
export interface ToolMarks {
  safe?: Record<string, string>;
  listed?: Record<string, string>;
  fresh?: string[];
  full?: true;
  off?: true;
}

/** The most tools kept of one server, and the longest name; a longer one asks unless the owner marked it. */
export const MARKS_MOST = 500;
export const NAME_MOST = 256;

const count = ({ safe, listed, fresh }: ToolMarks): number => new Set([...Object.keys(safe ?? {}), ...Object.keys(listed ?? {}), ...(fresh ?? [])]).size;

const without = (from: Record<string, string>, names: ReadonlySet<string>): Record<string, string> => named(Object.fromEntries(Object.entries(from).filter(([name]) => !names.has(name))));

/** No name is dropped for the bound but into the flag, which asks for more than the name did. */
const filled = (marks: ToolMarks): ToolMarks => {
  const { fresh, listed, ...rest } = marks;
  return { ...rest, ...(listed ? { listed: without(listed, new Set(fresh)) } : {}), full: true };
};

/**
 * The marks after a listing (`is`, each tool's hash), and which of its
 * tools ask: `changed`, safe ones not as they were marked; `fresh`, those that came
 * while the owner had one off. New is a tool the server did not list, as it
 * is now, before that; the first list of a server with no marks is not. Any
 * other seen safe for the first time is kept as it is now, and so is one the
 * entry has as safe by its own name (`byName`), but where names were dropped
 * and it may be one of them.
 */
export function judged(was: ToolMarks, is: Readonly<Record<string, string>>, safe: readonly string[], hasOff: boolean, byName: ReadonlySet<string>): { marks: ToolMarks; changed: string[]; fresh: string[] } {
  const marked = named(was.safe);
  const before = was.listed ?? was.safe;
  const known = named(before);
  const waiting = new Set(was.fresh);
  const strict = was.full === true || (hasOff && before !== undefined);
  const asks = new Set(Object.keys(is).filter((tool) => waiting.has(tool) || (marked[tool] === undefined && (tool.length > NAME_MOST || (strict && known[tool] !== is[tool] && (was.full === true || !byName.has(tool)))))));
  const pick = (tools: string[]): Record<string, string> => Object.fromEntries(tools.map((tool) => [tool, is[tool]!]));
  const frozen = was.full === true || (hasOff && was.listed !== undefined);
  const next: ToolMarks = {
    safe: Object.assign(marked, pick(safe.filter((tool) => marked[tool] === undefined && !asks.has(tool)))),
    ...(!frozen ? { listed: named(pick(Object.keys(is).filter((tool) => !asks.has(tool)))) } : was.listed ? { listed: was.listed } : {}),
    ...(was.full ? { full: true } : { fresh: [...waiting, ...[...asks].filter((tool) => !waiting.has(tool) && strict && tool.length <= NAME_MOST)] }),
    ...(hasOff ? { off: true } : {}),
  };
  if (!was.full && count(next) > MARKS_MOST) return judged(filled(was), is, safe, hasOff, byName);
  return { marks: next, changed: safe.filter((tool) => !asks.has(tool) && marked[tool] !== is[tool]), fresh: [...asks] };
}

/** What the owner said in one save: the tools they set, by the hash each was seen with, those of them that are safe, and those listed that they had not seen. */
export interface Said {
  set: Readonly<Record<string, string | undefined>>;
  safe: readonly string[];
  unseen: readonly string[];
  /** The marks start over from what the server lists now (`listed`), those that run unasked marked as they were seen (`safe`). */
  over?: { listed: Readonly<Record<string, string>>; safe: Readonly<Record<string, string>> };
}

/** What was marked safe stays marked, but for tools not listed now where there is no room for them all. */
function startedOver(kept: ToolMarks, { listed, safe }: NonNullable<Said["over"]>): ToolMarks {
  const marks = { safe: named({ ...kept.safe, ...safe }), listed };
  return count(marks) <= MARKS_MOST ? marks : { ...marks, safe: named(Object.fromEntries(Object.entries(marks.safe).filter(([tool]) => Object.hasOwn(listed, tool)))) };
}

/** The marks after the owner's word: none it sets is new any more, and those safe are so as they are; what they had not seen is new, whatever it was. */
export function settledBy(kept: ToolMarks, { set, safe, unseen, over }: Said): ToolMarks {
  const was: ToolMarks = over ? startedOver(kept, over) : kept;
  const seen = Object.entries(set).filter((t): t is [string, string] => t[1] !== undefined);
  const away = new Set(unseen);
  const next: ToolMarks = {
    safe: Object.assign(without(was.safe ?? {}, away), Object.fromEntries(seen.filter(([tool]) => safe.includes(tool)))),
    ...(was.listed || was.full ? { listed: Object.assign(without(was.listed ?? {}, away), Object.fromEntries(seen)) } : {}),
    ...(was.full ? { full: true } : { fresh: [...new Set([...(was.fresh ?? []), ...away])].filter((tool) => !Object.hasOwn(set, tool) && tool.length <= NAME_MOST) }),
  };
  return !was.full && count(next) > MARKS_MOST ? filled(next) : next;
}

/** The marks as the first Off comes with an entry given whole, no sheet drawn: none but the tools the entry names has been seen. */
export function unseenBut(was: ToolMarks, names: ReadonlySet<string>): ToolMarks {
  const known = [...Object.keys(was.safe ?? {}), ...Object.keys(was.listed ?? {})];
  return settledBy({ listed: {}, ...was }, { set: {}, safe: [], unseen: known.filter((tool) => !names.has(tool)) });
}
