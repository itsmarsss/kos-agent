/** The longest a call's arguments run and are still laid out whole: past it only a head of them is, which says so. */
export const ASK_MAX = 200_000;
/** Of a call past it: how much of each text is laid out, how much in all, and how deep. */
const TEXT_MAX = 4_000;
const HEAD_MAX = 40_000;
const DEPTH_MAX = 12;

/** The head of a call too long to lay out: each text cut where its "…" is, and how much of the whole is there. */
export interface AskHead {
  args: string | Record<string, unknown>;
  shown: number;
  of: number;
}

function parsed(args: string): unknown {
  try {
    return JSON.parse(args) as unknown;
  } catch {
    return undefined;
  }
}

const isList = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A value cut to what is left of a head, in the order a card reads it: short arguments before lists, so no long one hides a path. */
function headOf(value: unknown, left: { chars: number }, depth = 0): unknown {
  if (typeof value === "string") {
    const kept = value.slice(0, Math.min(TEXT_MAX, Math.max(0, left.chars)));
    left.chars -= kept.length + 2;
    return kept.length < value.length ? `${kept}…` : value;
  }
  if (!value || typeof value !== "object") {
    left.chars -= 5;
    return value;
  }
  if (depth >= DEPTH_MAX) return "…";
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      if (left.chars <= 0) return [...out, "…"];
      out.push(headOf(item, left, depth + 1));
    }
    return out;
  }
  const kept = new Map<string, unknown>();
  const entries = Object.entries(value);
  const flat = ([, v]: [string, unknown]): boolean => !v || typeof v !== "object";
  for (const [key, item] of [...entries.filter(flat), ...entries.filter((e) => !flat(e))]) {
    if (left.chars <= 0) break;
    const name = key.length > TEXT_MAX ? `${key.slice(0, TEXT_MAX)}…` : key;
    left.chars -= name.length;
    kept.set(name, headOf(item, left, depth + 1));
  }
  return Object.fromEntries(kept);
}

/** The head of a call's arguments, where they are too long to lay out whole; nothing for one that is not. */
export function askHead(args: string | Record<string, unknown>): AskHead | undefined {
  const of = typeof args === "string" ? args.length : isList(args) ? JSON.stringify(args).length : 0;
  if (of <= ASK_MAX) return undefined;
  const value = typeof args === "string" ? parsed(args) : args;
  const head = isList(value) ? (headOf(value, { chars: HEAD_MAX }) as Record<string, unknown>) : `${String(args).slice(0, TEXT_MAX)}…`;
  return { args: head, shown: typeof head === "string" ? head.length - 1 : Math.min(of, JSON.stringify(head).length), of };
}

/** A call's arguments as they are laid out, the head of one too long; an empty list for anything that is not one. */
export function argsOf(given: string | Record<string, unknown>): Record<string, unknown> {
  const args = askHead(given)?.args ?? given;
  const value = typeof args === "string" ? parsed(args) : args;
  return isList(value) ? value : {};
}
