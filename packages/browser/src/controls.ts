import * as inpage from "./inpage.js";
import { parseKeys } from "./keys.js";
import type { PageHands, Spot } from "./pagehands.js";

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
const NUMBER = /^-?\d+(\.\d+)?$/;
const INPUT_SHAPES: Readonly<Record<string, { shape: RegExp; say: string }>> = {
  range: { shape: NUMBER, say: "a number" },
  number: { shape: NUMBER, say: "a number" },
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

/** The most presses of an arrow key one slider is given. */
const SLIDER_PRESSES_MAX = 200;

/**
 * A control set to a value: a slider, the browser's own or one the page
 * draws (role=slider), or a date, time, number or colour field. Never a
 * field that is typed into, a password least of all: those are `fill`'s,
 * or the vault's. What it holds afterwards is said only as the number or
 * the date the browser keeps for it.
 */
export async function setControl(page: PageHands, node: Spot, label: string, value: string): Promise<string> {
  const control = await page.call<SetControl>(node, inpage.controlOf);
  if (control.kind === "slider") return slide(page, node, label, control, value);
  const bad = control.kind === "input" ? badInputValue(control.type, value) : "it is not a slider or a date, time, number or colour field";
  if (bad) throw new Error(`${label} cannot be set to that: ${bad}${control.kind === "input" && SET_INPUTS.includes(control.type) ? "" : "; fill types into a field, select picks from a list"}`);
  let held = "";
  await page.acting(async () => {
    held = await page.call<string>(node, inpage.setValue, [{ value }]);
  });
  if (held === value) return `set ${label} to ${value}`;
  // A range keeps the nearest value it can hold; said as the number it is.
  if (NUMBER.test(held)) return `set ${label}; it holds ${held}, the nearest it takes to ${value}`;
  throw new Error(`${label} would not take that value`);
}

/**
 * A slider the page draws, taken to a value: by the arrow keys when it
 * takes the keyboard, one press to learn how far each moves it and then as
 * many as are left; where it does not, or keys do not bring it there, by a
 * press on its track at the place the value sits.
 * Checked against what the slider says it holds (aria-valuenow).
 */
async function slide(page: PageHands, node: Spot, label: string, slider: Extract<SetControl, { kind: "slider" }>, value: string): Promise<string> {
  const want = Number(value);
  if (value === "" || !Number.isFinite(want) || want < slider.min || want > slider.max) throw new Error(`${label} is a slider from ${slider.min} to ${slider.max}; set it to a number in that range`);
  const now = async (): Promise<number | null> => {
    const seen = await page.call<SetControl>(node, inpage.controlOf).catch(() => undefined);
    return seen?.kind === "slider" ? seen.now : null;
  };
  const onTrack = (): Promise<void> => {
    const along = alongTrack(want, slider.min, slider.max);
    return page.pressAt(node, label, slider.vertical ? 0.5 : along, slider.vertical ? 1 - along : 0.5);
  };
  const start = slider.now;
  // One that does not say where it stands can only be pressed where the value would sit, and looked at.
  if (start === null) {
    await page.acting(onTrack);
    return `pressed ${label} where ${want} sits on it; it does not say what it holds, so look`;
  }
  let at: number | null = start;
  await page.acting(async () => {
    if (sameValue(start, want)) return;
    // Keys only for one that takes the keyboard: a key nothing takes is the page's to scroll by.
    if (await page.call<boolean>(node, inpage.focusOn).catch(() => false)) {
      const [more, less] = slider.vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowRight", "ArrowLeft"];
      const [first, other] = want > start ? [more, less] : [less, more];
      await page.key(parseKeys(first));
      at = await now();
      const presses = at === null ? undefined : pressesFor(want - at, at - start);
      if (presses) {
        await page.key(parseKeys(presses > 0 ? first : other), Math.min(Math.abs(presses), SLIDER_PRESSES_MAX));
        at = await now();
      }
      if (at !== null && sameValue(at, want)) return;
    }
    await onTrack();
    at = await now();
  });
  if (at !== null && sameValue(at, want)) return `set ${label} to ${want}`;
  throw new Error(`${label} did not go to ${want}${at === null ? "" : `: it is at ${String(at)}`}; it may move in steps that miss it, or want its handle dragged ({drag: {from, to: {target, x, y}}})`);
}
