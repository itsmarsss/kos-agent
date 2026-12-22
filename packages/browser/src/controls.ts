/**
 * Controls a step sets to a value rather than types into: a slider, native
 * or drawn by the page (role=slider), and the browser's own date, time,
 * number and colour fields. What kind an element is, what a value for it
 * must look like, and how far a slider is from where it is wanted.
 */

/** What an element is, as `set` sees it (read in the page by inpage.controlOf). */
export type SetControl =
  | { kind: "input"; type: string }
  | { kind: "slider"; min: number; max: number; now: number | null; vertical: boolean }
  | { kind: "other" };

/** The inputs `set` writes, each with the shape its value takes; anything else is a field to fill, and a password never one of them. */
const INPUT_SHAPES: Readonly<Record<string, { shape: RegExp; say: string }>> = {
  range: { shape: /^-?\d+(\.\d+)?$/, say: "a number" },
  number: { shape: /^-?\d+(\.\d+)?$/, say: "a number" },
  date: { shape: /^\d{4}-\d{2}-\d{2}$/, say: "a date as YYYY-MM-DD" },
  time: { shape: /^\d{2}:\d{2}(:\d{2})?$/, say: "a time as HH:MM" },
  "datetime-local": { shape: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, say: "a date and time as YYYY-MM-DDTHH:MM" },
  month: { shape: /^\d{4}-\d{2}$/, say: "a month as YYYY-MM" },
  week: { shape: /^\d{4}-W\d{2}$/, say: "a week as YYYY-Www" },
  color: { shape: /^#[0-9a-f]{6}$/i, say: "a colour as #rrggbb" },
};

/** The input types `set` writes. */
export const SET_INPUTS: readonly string[] = Object.keys(INPUT_SHAPES);

/** Why a value will not go into an input of this type, or undefined when it has the shape that type takes. */
export function badInputValue(type: string, value: string): string | undefined {
  const known = INPUT_SHAPES[type];
  if (!known) return "it is not a slider or a date, time, number or colour field";
  return known.shape.test(value) ? undefined : `it takes ${known.say}`;
}

/** Two slider values that are the same but for a float's rounding. */
export function sameValue(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-6;
}

/**
 * Presses of a key that moved a slider by `moved` each, to take it `by`
 * further: negative when the other way. Undefined when the key moved nothing.
 */
export function pressesFor(by: number, moved: number): number | undefined {
  return sameValue(moved, 0) ? undefined : Math.round(by / moved);
}

/** Where along its track a slider's value sits, 0 at its least and 1 at its most. */
export function alongTrack(value: number, min: number, max: number): number {
  return max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
}
