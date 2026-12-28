import { named } from "./mcp.js";

/**
 * What KOS keeps of an approved server's tools, each by its hash: the safe
 * ones as marked or first seen so (`safe`), and those it listed last, or,
 * while one is off, as that began (`listed`). `fresh` names those that came
 * while one was off, which ask until the owner sets them. `full`: there were
 * too many to keep, so no more is taken from what the server lists, and what
 * is in neither map asks, for as long as the entry is approved.
 */
export interface ToolMarks {
  safe?: Record<string, string>;
  listed?: Record<string, string>;
  fresh?: string[];
  full?: true;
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
 * The marks after a listing (`is`, each tool's hash), and which of its safe
 * tools ask: `changed`, not as they were marked; `fresh`, those that came
 * while the owner had one off. New is a tool the server did not list, as it
 * is now, before that; the first list of a server with no marks is not. Any
 * other seen safe for the first time is kept as it is now.
 */
export function judged(was: ToolMarks, is: Readonly<Record<string, string>>, safe: readonly string[], hasOff: boolean): { marks: ToolMarks; changed: string[]; fresh: string[] } {
  const marked = named(was.safe);
  const before = was.listed ?? was.safe;
  const known = named(before);
  const waiting = new Set(was.fresh);
  const strict = was.full === true || (hasOff && before !== undefined);
  const asks = new Set(Object.keys(is).filter((tool) => waiting.has(tool) || (marked[tool] === undefined && (tool.length > NAME_MOST || (strict && known[tool] !== is[tool])))));
  const pick = (tools: string[]): Record<string, string> => Object.fromEntries(tools.map((tool) => [tool, is[tool]!]));
  const fresh = safe.filter((tool) => asks.has(tool));
  const frozen = was.full === true || (hasOff && was.listed !== undefined);
  const next: ToolMarks = {
    safe: Object.assign(marked, pick(safe.filter((tool) => marked[tool] === undefined && !asks.has(tool)))),
    ...(!frozen ? { listed: named(pick(Object.keys(is).filter((tool) => !asks.has(tool)))) } : was.listed ? { listed: was.listed } : {}),
    ...(was.full ? { full: true } : { fresh: [...waiting, ...[...asks].filter((tool) => !waiting.has(tool) && strict && tool.length <= NAME_MOST)] }),
  };
  if (!was.full && count(next) > MARKS_MOST) return judged(filled(was), is, safe, hasOff);
  return { marks: next, changed: safe.filter((tool) => !asks.has(tool) && marked[tool] !== is[tool]), fresh };
}

/** What the owner said in one save: the tools they set, by the hash each was seen with, those of them that are safe, and those listed that they had not seen. */
export interface Said {
  set: Readonly<Record<string, string | undefined>>;
  safe: readonly string[];
  unseen: readonly string[];
}

/** The marks after the owner's word: none it sets is new any more, and those safe are so as they are; what they had not seen is new, whatever it was. */
export function settledBy(was: ToolMarks, { set, safe, unseen }: Said): ToolMarks {
  const seen = Object.entries(set).filter((t): t is [string, string] => t[1] !== undefined);
  const away = new Set(unseen);
  const next: ToolMarks = {
    safe: Object.assign(without(was.safe ?? {}, away), Object.fromEntries(seen.filter(([tool]) => safe.includes(tool)))),
    ...(was.listed || was.full ? { listed: Object.assign(without(was.listed ?? {}, away), Object.fromEntries(seen)) } : {}),
    ...(was.full ? { full: true } : { fresh: [...new Set([...(was.fresh ?? []), ...away])].filter((tool) => !Object.hasOwn(set, tool)) }),
  };
  return !was.full && count(next) > MARKS_MOST ? filled(next) : next;
}
