import type { AskTargets, RefTarget } from "@kos/shared";

/**
 * The elements a turn's looks at a page named, by ref, so an ask for a step
 * aimed at "@e370" can say it clicks “Create key” rather than a ref that
 * means nothing to the owner.
 *
 * Read from the text the browser tools returned (packages/browser's
 * snapshot lines: `button "Create key" [focused] @e370`), the same words
 * the model chose the ref from. A ref keeps its element while its document
 * lives, and a new document numbers its refs from e1 again: a look that
 * names a known ref as something else is a new page, and what the old one
 * named is dropped. A name is the page's own text, so a card quotes it as
 * the page's words; it never stands in for the arguments, which Details
 * shows as they are.
 */
export class SeenRefs {
  private refs = new Map<string, RefTarget>();

  /** Keep the elements a browser result names. */
  note(text: string): void {
    const named = refsIn(text);
    if (!named.size) return;
    const moved = [...named].some(([ref, seen]) => {
      const known = this.refs.get(ref);
      return known !== undefined && (known.role !== seen.role || known.name !== seen.name);
    });
    if (moved) this.refs = new Map();
    for (const [ref, seen] of named) this.refs.set(ref, seen);
  }

  /** The elements a call's arguments point at by ref, as the looks named them; undefined when it names none known. */
  targetsOf(input: Record<string, unknown>): AskTargets | undefined {
    const out: Record<string, RefTarget> = {};
    const walk = (v: unknown): void => {
      if (typeof v === "string") {
        const ref = REF_ARG.exec(v)?.[1];
        const seen = ref ? this.refs.get(ref) : undefined;
        if (ref && seen) out[ref] = seen;
      } else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") for (const [key, inner] of Object.entries(v)) if (!WORDS.has(key)) walk(inner);
    };
    walk(input);
    return Object.keys(out).length ? out : undefined;
  }
}

/** Arguments that carry words or addresses, never an element: "@e4" typed is text. */
const WORDS = new Set(["text", "values", "url", "intent", "key"]);

/** A ref as a step's argument gives it. */
const REF_ARG = /^@(e\d+)$/;

/** One element's line of a look: its role, its quoted name, its state and value, then its ref. */
const REF_LINE = /^[ \t]*([A-Za-z]+)(?: "((?:[^"\\\n]|\\.)*)")?(?: \[[^\]\n]*\])?(?: = "(?:[^"\\\n]|\\.)*")? @(e\d+)(?: \(\+\d+ more like it\))?[ \t]*$/gm;

/** The longest name kept for a ref: a card shows far less. */
const NAME_MAX = 200;

/** Every element a look's text names, by ref. */
export function refsIn(text: string): Map<string, RefTarget> {
  const out = new Map<string, RefTarget>();
  for (const m of text.matchAll(REF_LINE)) {
    const name = m[2]?.replace(/\\(.)/g, "$1").trim().slice(0, NAME_MAX);
    out.set(m[3]!, name ? { role: m[1]!, name } : { role: m[1]! });
  }
  return out;
}
