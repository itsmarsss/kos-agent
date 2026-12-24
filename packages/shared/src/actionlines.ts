/**
 * An action written as a line: "click @e12", "fill @e4 Ada", "click 261,230",
 * "type hello", "key cmd+a" on a computer; "fill @e4 Ada", "click @e9",
 * "press Enter" on a page. The same
 * action as its object form says in a fraction of the tokens, and a run of
 * actions is only as quick as the model can write it: at 36 tokens an action
 * a ten-action run takes two seconds to write and one to do.
 *
 * A line is only another spelling. A call's lines are made into the object
 * form at the guard's door (ToolRisk.shape), before the call is refused,
 * judged, shown or run, so the risk rules, the owner's card, the audit and
 * the runner read one shape; a line that cannot be read is left as it is,
 * which the rules count as acting and the runner refuses. A stored call
 * still holds what the model wrote, so whatever words a step for a reader
 * (format-action.ts) reads lines the same way.
 */

const POINT = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/;
/** A control of the last look, as a computer's line names it. */
const REF = /^@e[1-9][0-9]{0,6}$/;

/** The verbs a line may begin with, each with its action; an action's own name is taken too. */
const VERBS: ReadonlyMap<string, string> = new Map([
  ["click", "left_click"],
  ["left_click", "left_click"],
  ["right_click", "right_click"],
  ["middle_click", "middle_click"],
  ["double_click", "double_click"],
  ["triple_click", "triple_click"],
  ["move", "mouse_move"],
  ["mouse_move", "mouse_move"],
  ["drag", "left_click_drag"],
  ["left_click_drag", "left_click_drag"],
  ["scroll", "scroll"],
  ["type", "type"],
  ["key", "key"],
  ["wait", "wait"],
  ["screenshot", "screenshot"],
  ["read", "read"],
  ["zoom", "zoom"],
  ["fill", "fill"],
  ["focus", "focus"],
  ["scroll_to", "scroll_to"],
  ["pick", "pick"],
  ["open", "open"],
]);

const DIRECTIONS = new Set(["up", "down", "left", "right"]);

function point(word: string | undefined): [number, number] | undefined {
  const m = word === undefined ? null : POINT.exec(word);
  return m ? [Number(m[1]), Number(m[2])] : undefined;
}

/** Where a computer's step lands, as its line says it: a ref of the last look, or a point; nothing for neither. */
function place(word: string | undefined): { ref: string } | { coordinate: [number, number] } | undefined {
  if (word !== undefined && REF.test(word)) return { ref: word };
  const at = point(word);
  return at ? { coordinate: at } : undefined;
}

/** The computer action a line spells, in its object form; nothing for a line that spells none. */
export function computerLine(line: string): Record<string, unknown> | undefined {
  const space = line.search(/\s/);
  const verb = (space < 0 ? line : line.slice(0, space)).toLowerCase();
  // A map, not an object: "constructor" and "__proto__" are no verbs.
  const action = VERBS.get(verb);
  if (!action) return undefined;
  // What is typed is everything after the verb's one space, as written.
  if (action === "type") return space < 0 || line.length === space + 1 ? undefined : { action, text: line.slice(space + 1) };
  if (action === "fill") {
    // The field by its ref, then what it is to hold, everything after the ref's one space as written; none empties it.
    const after = space < 0 ? "" : line.slice(space + 1);
    const cut = after.search(/\s/);
    const ref = cut < 0 ? after : after.slice(0, cut);
    return REF.test(ref) ? { action, ref, text: cut < 0 ? "" : after.slice(cut + 1) } : undefined;
  }
  const words = space < 0 ? [] : line.slice(space + 1).trim().split(/\s+/).filter(Boolean);
  switch (action) {
    case "screenshot":
    case "read":
      return words.length ? undefined : { action };
    case "key":
      return words.length ? { action, text: words.join(" ") } : undefined;
    case "wait": {
      // How long, then the words to wait for, if any.
      const seconds = Number(words[0]);
      if (!words.length || !Number.isFinite(seconds) || seconds < 0) return undefined;
      return { action, duration: seconds, ...(words.length > 1 ? { text: words.slice(1).join(" ") } : {}) };
    }
    case "zoom": {
      const region = words.join(",").split(",").map(Number);
      return region.length === 4 && region.every(Number.isFinite) ? { action, region } : undefined;
    }
    case "left_click_drag": {
      const [from, to] = [point(words[0]), point(words[1])];
      return from && to && words.length === 2 ? { action, start_coordinate: from, coordinate: to } : undefined;
    }
    case "scroll": {
      const [direction, ...rest] = words;
      if (!direction || !DIRECTIONS.has(direction)) return undefined;
      const at = place(rest.at(-1));
      const amounts = at ? rest.slice(0, -1) : rest;
      const amount = Number(amounts[0]);
      if (amounts.length > 1 || (amounts.length === 1 && !(Number.isFinite(amount) && amount >= 1))) return undefined;
      return { action, scroll_direction: direction, ...(amounts.length ? { scroll_amount: amount } : {}), ...at };
    }
    case "focus":
    case "scroll_to":
      return words.length === 1 && REF.test(words[0]!) ? { action, ref: words[0] } : undefined;
    case "pick": {
      // An item of the pop-up a ref names, or a path from the menu bar: the words as written, one space between them.
      const of = REF.test(words[0] ?? "") ? words[0] : undefined;
      const item = (of ? words.slice(1) : words).join(" ");
      return item ? { action, ...(of ? { ref: of } : {}), text: item } : undefined;
    }
    case "open":
      return words.length ? { action, text: words.join(" ") } : undefined;
    case "mouse_move": {
      const at = point(words[0]);
      return at && words.length === 1 ? { action, coordinate: at } : undefined;
    }
    default: {
      // A click: where, and the keys held.
      const at = place(words[0]);
      return at ? { action, ...at, ...(words.length > 1 ? { text: words.slice(1).join("+") } : {}) } : undefined;
    }
  }
}

/** Page steps whose line is the verb and its target, which may hold spaces: a ref, a CSS selector, a text selector. */
const TARGETED = new Set(["click", "dblclick", "rightclick", "hover", "check", "uncheck"]);
/** Page steps whose line is the verb, a target with no space in it, and the rest as written. */
const WORDED = new Set(["fill", "type"]);
const WAITS = new Set(["text", "selector", "gone"]);

/**
 * The page step a line spells, in its object form; nothing for a line that
 * spells none. A target with a space in it (a text selector) fits only where
 * the line ends with it: a fill or a select of one is written as an object.
 */
export function browserLine(line: string): Record<string, unknown> | undefined {
  const space = line.search(/\s/);
  const verb = space < 0 ? line : line.slice(0, space);
  const after = space < 0 ? "" : line.slice(space + 1);
  const rest = after.trim();
  if (TARGETED.has(verb) || verb === "open") return rest ? { [verb]: rest } : undefined;
  if (WORDED.has(verb)) {
    // The text is everything after the target's one space, as written; a fill may empty a field.
    const cut = after.search(/\s/);
    const target = cut < 0 ? after : after.slice(0, cut);
    if (!target || (verb === "type" && cut < 0)) return undefined;
    return { [verb]: { target, text: cut < 0 ? "" : after.slice(cut + 1) } };
  }
  const words = rest ? rest.split(/\s+/) : [];
  switch (verb) {
    case "press": {
      const times = Number(words[1]);
      if (words.length === 1) return { press: words[0] };
      return words.length === 2 && Number.isInteger(times) && times >= 1 ? { press: times === 1 ? words[0] : { key: words[0], times } } : undefined;
    }
    case "set":
    case "select": {
      const value = rest.slice(words[0]?.length ?? 0).trim();
      if (words.length < 2) return undefined;
      return verb === "set" ? { set: { target: words[0], value } } : { select: { target: words[0], values: [value] } };
    }
    case "scroll":
      return rest ? { scroll: rest } : undefined;
    case "go":
      return words.length === 1 ? { go: words[0] } : undefined;
    case "read":
      return { read: rest || true };
    case "dialog":
      return words.length === 1 ? { dialog: words[0] } : undefined;
    case "wait": {
      const [kind, ...more] = words;
      if (kind === undefined) return undefined;
      if (words.length === 1 && /^\d+$/.test(kind)) return { wait: Number(kind) };
      if (kind === "sleep") return more.length === 1 && /^\d+$/.test(more[0]!) ? { wait: { sleep: Number(more[0]) } } : undefined;
      return WAITS.has(kind) && more.length ? { wait: { [kind]: rest.slice(kind.length).trim() } } : undefined;
    }
    default:
      return undefined;
  }
}

/** How each tool that takes a run of actions reads a line. */
const READERS: ReadonlyMap<string, (line: string) => Record<string, unknown> | undefined> = new Map([
  ["computer.act", computerLine],
  ["browser.act", browserLine],
]);

/** One action of a tool's run as its object form: a line read, anything else (an object, a line that spells nothing) as it came. */
export function actionOf(tool: string, item: unknown): unknown {
  return typeof item === "string" ? (READERS.get(tool)?.(item) ?? item) : item;
}

/**
 * A call's run in its one form: under `actions`, each line made into its
 * object. `steps`, the browser's older name for the list, is moved to
 * `actions` when it came alone, so every rule and the runner read one field.
 * A call that gives both, or a computer's call that says `steps`, is left
 * for runRefusal to refuse. The same call when it is already in that form.
 */
export function withLines(tool: string, input: Record<string, unknown>): Record<string, unknown> {
  const { steps, ...rest } = input;
  const older = tool === "browser.act" && input["actions"] === undefined && Array.isArray(steps);
  const run = older ? steps : input["actions"];
  if (!Array.isArray(run)) return input;
  if (!older && !run.some((a) => typeof a === "string")) return input;
  return { ...(older ? rest : input), actions: run.map((a) => actionOf(tool, a)) };
}

/**
 * Why a call's run is refused before anything is judged, asked or done: its
 * list said twice or under a name its tool does not take (rules would read
 * one and the runner the other), a single action given beside a run, or a
 * line that spells no action. Nothing for a call that may be judged. Read on
 * the call as withLines left it.
 */
export function runRefusal(tool: string, input: Record<string, unknown>): string | undefined {
  if (input["actions"] !== undefined && input["steps"] !== undefined) return "give the actions as `actions` alone, not with `steps`";
  if (tool === "computer.act" && input["steps"] !== undefined) return "computer.act takes a run as `actions`; `steps` is not read";
  if (tool === "computer.act" && input["actions"] !== undefined && input["action"] !== undefined) return "give one `action`, or a run as `actions`, not both";
  const run = input["actions"];
  if (!Array.isArray(run)) return undefined;
  const at = run.findIndex((a) => typeof a === "string");
  return at < 0 ? undefined : `step ${at + 1}: "${String(run[at]).slice(0, 60)}" spells no action; nothing was done. Write it as a line the tool lists, or as an object.`;
}
