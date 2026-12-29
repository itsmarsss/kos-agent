/** The longest a call's arguments run and are still laid out whole: past it only a head of them is, which says so. */
export const ASK_MAX = 100_000;
/** How much of a call past it is laid out, how much of one argument its title is read from, and how deep. */
const HEAD_MAX = 40_000;
const NAMED_MAX = 4_000;
const DEPTH_MAX = 12;
/** The least of an argument worth showing: one with less room is named instead. */
const PART_MIN = 24;

type Args = Record<string, unknown>;

/** The head of a call too long to lay out. */
export interface AskHead {
  /** Its arguments, each long one cut in its middle, saying there how much is left out. */
  args: string | Args;
  shown: number;
  of: number;
  /** The arguments left out altogether, by name. */
  missing: string[];
}

function parsed(args: string): unknown {
  try {
    return JSON.parse(args) as unknown;
  } catch {
    return undefined;
  }
}

const isList = (v: unknown): v is Args => !!v && typeof v === "object" && !Array.isArray(v);
const sizeOf = (v: unknown): number => (typeof v === "string" ? v.length + 2 : (JSON.stringify(v) ?? "").length);
const leftOut = (n: number, what: string): string => `⟨${n.toLocaleString("en-US")} ${what} left out⟩`;

/** A text's start and end with how much is left out between, or as much of it as there is room for. */
export function cutText(text: string, room: number): string {
  if (text.length <= room) return text;
  const mark = leftOut(text.length, "characters");
  const kept = Math.max(0, room - (room > 2 * mark.length ? mark.length : 1));
  const end = Math.floor(kept * 0.4);
  return `${text.slice(0, kept - end)}${room > 2 * mark.length ? leftOut(text.length - kept, "characters") : "…"}${text.slice(text.length - end)}`;
}

/** What of a list there is room for, from its start and from its end. */
function cutList(list: unknown[], room: number, missing: string[], name: string, depth: number): unknown[] {
  const take = (items: Iterable<unknown>, budget: number): unknown[] => {
    const out: unknown[] = [];
    let left = budget;
    for (const item of items) {
      if (left < PART_MIN) break;
      out.push(laid(item, left, missing, name, depth + 1));
      left -= sizeOf(item) + 1;
    }
    return out;
  };
  const start = take(list, room * 0.6);
  const rest = list.length - start.length;
  const end = take((function* () {
    for (let i = list.length - 1; i >= start.length; i--) yield list[i];
  })(), room * 0.4).reverse();
  return [...start, ...(rest > end.length ? [leftOut(rest - end.length, "more")] : []), ...end];
}

/**
 * The arguments there is room for, the shortest first and an equal share to
 * each long one: no long argument, nor many, push out a short one, which is
 * where a path, an amount or an address stands. The rest are named.
 */
function cutFields(args: Args, room: number, missing: string[], name: string, depth: number): Args {
  const fields = Object.entries(args).map(([key, value]) => ({ key, value, size: key.length + sizeOf(value) + 4 }));
  const kept = new Map<string, [string, unknown]>();
  let left = room;
  [...fields].sort((a, b) => a.size - b.size).forEach(({ key, value, size }, i) => {
    const share = Math.floor(left / (fields.length - i));
    const called = cutText(key, Math.floor(share / 2));
    if (size > share && share - called.length - 4 < PART_MIN) {
      missing.push(name ? `${name}.${key}` : key);
      return;
    }
    kept.set(key, size <= share ? [key, value] : [called, laid(value, share - called.length - 4, missing, name ? `${name}.${key}` : key, depth + 1)]);
    left -= Math.min(size, share);
  });
  return Object.fromEntries(fields.flatMap(({ key }) => (kept.has(key) ? [kept.get(key)!] : [])));
}

function laid(value: unknown, room: number, missing: string[], name: string, depth: number): unknown {
  if (sizeOf(value) <= room) return value;
  if (typeof value === "string") return cutText(value, room);
  if (depth >= DEPTH_MAX || !value || typeof value !== "object") return "…";
  return Array.isArray(value) ? cutList(value, room, missing, name, depth) : cutFields(value as Args, room, missing, name, depth);
}

/** A call's arguments as they are, or nothing in them for what is no list of them. */
export function argsOf(args: string | Args): Args {
  const value = typeof args === "string" ? parsed(args) : args;
  return isList(value) ? value : {};
}

/** Whether a call is too long to lay out whole: it takes no yes but on the dashboard, once its Details are open. */
export function askIsCut(args: string | Args): boolean {
  return (typeof args === "string" ? args.length : isList(args) ? sizeOf(args) : 0) > ASK_MAX;
}

/** The head of a call's arguments, where they are too long to lay out whole; nothing for one that is not. */
export function askHead(args: string | Args): AskHead | undefined {
  if (!askIsCut(args)) return undefined;
  const of = typeof args === "string" ? args.length : sizeOf(args);
  const missing: string[] = [];
  const value = typeof args === "string" ? parsed(args) : args;
  const head = isList(value) ? cutFields(value, HEAD_MAX, missing, "", 0) : cutText(String(args), HEAD_MAX);
  return { args: head, shown: Math.min(of, sizeOf(head)), of, missing };
}

/** The arguments a call is titled from: every one of them there however long the call, a long one by its start and end. */
export function askNamed(args: string | Args): string | Args {
  if (!askIsCut(args)) return args;
  const value = typeof args === "string" ? parsed(args) : args;
  if (!isList(value)) return cutText(String(args), NAMED_MAX);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, laid(item, NAMED_MAX, [], key, 1)]));
}
