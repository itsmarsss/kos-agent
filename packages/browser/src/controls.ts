import * as inpage from "./inpage.js";
import { parseKeys } from "./keys.js";
import type { PageHands, Spot } from "./pagehands.js";

/**
 * Controls a step sets to a value rather than types into: a slider, native
 * or drawn by the page (role=slider), and the browser's own date, time,
 * number and colour fields. What kind an element is, what a value for it
 * must look like, and how far a slider is from where it is wanted.
 */

/** Why a control cannot be set by hand, when it cannot: a person could not change it either. */
export type ControlOff = "disabled" | "read-only" | "hidden";

/** What an element is, as `set` sees it (read in KOS's own world of the page by inpage.controlOf). */
export type SetControl =
  | { kind: "input"; type: string; off?: ControlOff }
  | { kind: "slider"; min: number; max: number; now: number | null; vertical: boolean; off?: ControlOff }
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
/** How long a slider is given to begin saying where it stands after it was moved: one drawn by a framework says so a moment later. */
const SLIDER_SAYS_MS = 100;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * What the page answered about a control, taken as nothing more than it may
 * be: a known kind, numbers that are numbers, a type that is a word. The
 * answer comes from KOS's own world, where the page's scripts have redefined
 * nothing, and is still checked here, so nothing but a number or a known
 * word can reach what a step says.
 */
export function checkedControl(raw: unknown): SetControl {
  const c = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const word = checkedOff(c["off"]);
  const off: { off?: ControlOff } = word ? { off: word } : {};
  if (c["kind"] === "input" && typeof c["type"] === "string" && /^[a-z-]{1,20}$/.test(c["type"])) return { kind: "input", type: c["type"], ...off };
  if (c["kind"] === "slider" && finite(c["min"]) && finite(c["max"]) && (c["now"] === null || finite(c["now"]))) return { kind: "slider", min: c["min"], max: c["max"], now: c["now"], vertical: c["vertical"] === true, ...off };
  return { kind: "other" };
}

/** Why a field cannot be set or filled, as KOS's own world of its frame said it (inpage.fieldOff, controlOf): one of the known words, or nothing. */
export function checkedOff(raw: unknown): ControlOff | undefined {
  return raw === "disabled" || raw === "read-only" || raw === "hidden" ? raw : undefined;
}

/** A value a control holds, as a step may say it: only one of the shape its type takes, and not one KOS's cleaning changes (a filled secret's digits). */
function sayable(page: PageHands, type: string, held: unknown): string | undefined {
  return typeof held === "string" && badInputValue(type, held) === undefined && page.clean(held) === held ? held : undefined;
}

/**
 * A control set to a value: a slider, the browser's own or one the page
 * draws (role=slider), or a date, time, number or colour field. Never a
 * field that is typed into, a password least of all: those are `fill`'s,
 * or the vault's; never one a person could not set (disabled, read-only,
 * not drawn); and never a field that holds a secret KOS filled, or any
 * field of a page one was filled in and come back to. What it holds
 * afterwards is said only as the number or the date the browser keeps for
 * it, read in KOS's own world and checked again here.
 */
export async function setControl(page: PageHands, node: Spot, label: string, value: string): Promise<string> {
  const held = page.held(node);
  if (held) throw new Error(`setting ${label} is refused: ${held}`);
  const control = checkedControl(await page.own<unknown>(node, inpage.controlOf));
  if (control.kind !== "other" && control.off) throw new Error(`${label} is ${control.off}, so it cannot be set`);
  if (control.kind === "slider") return slide(page, node, label, control, value);
  const bad = control.kind === "input" ? badInputValue(control.type, value) : "it is not a slider or a date, time, number or colour field";
  if (bad) throw new Error(`${label} cannot be set to that: ${bad}${control.kind === "input" && SET_INPUTS.includes(control.type) ? "" : "; fill types into a field, select picks from a list"}`);
  const type = control.kind === "input" ? control.type : "";
  let now: unknown;
  await page.acting(async () => {
    now = await page.own<unknown>(node, inpage.setValue, [{ value }]);
  });
  if (now === value) return `set ${label} to ${value}`;
  // A range keeps the nearest value it can hold; said as the number it is, or not at all.
  const said = type === "range" ? sayable(page, type, now) : undefined;
  if (said !== undefined) return `set ${label}; it holds ${said}, the nearest it takes to ${value}`;
  throw new Error(`${label} would not take that value; look to see what it holds now`);
}

/**
 * A slider the page draws, taken to a value: by the arrow keys when it
 * takes the keyboard, one press to learn how far each moves it and then as
 * many as are left (SLIDER_PRESSES_MAX at most); where it does not, or keys
 * do not bring it there, by a press on its track at the place the value
 * sits, refused when something covers that place. Checked against what the
 * slider says it holds (aria-valuenow), once the page has had a moment to
 * say it.
 */
async function slide(page: PageHands, node: Spot, label: string, slider: Extract<SetControl, { kind: "slider" }>, value: string): Promise<string> {
  const want = Number(value);
  if (value === "" || !Number.isFinite(want) || want < slider.min || want > slider.max) throw new Error(`${label} is a slider from ${slider.min} to ${slider.max}; set it to a number in that range`);
  const now = async (): Promise<number | null> => {
    await page.quiet(SLIDER_SAYS_MS);
    const seen = checkedControl(await page.own<unknown>(node, inpage.controlOf).catch(() => undefined));
    return seen.kind === "slider" ? seen.now : null;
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
  let capped = false;
  await page.acting(async () => {
    if (sameValue(start, want)) return;
    // Keys only for one that takes the keyboard: a key nothing takes is the page's to scroll by.
    if (await page.own<unknown>(node, inpage.focusOn).catch(() => false) === true) {
      const [more, less] = slider.vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowRight", "ArrowLeft"];
      const [first, other] = want > start ? [more, less] : [less, more];
      await page.key(parseKeys(first));
      at = await now();
      const presses = at === null ? undefined : pressesFor(want - at, at - start);
      if (presses) {
        capped = Math.abs(presses) > SLIDER_PRESSES_MAX;
        await page.key(parseKeys(presses > 0 ? first : other), Math.min(Math.abs(presses), SLIDER_PRESSES_MAX));
        at = await now();
      }
      if (at !== null && sameValue(at, want)) return;
    }
    await onTrack();
    at = await now();
  });
  if (at !== null && sameValue(at, want)) return `set ${label} to ${want}`;
  const stands = at === null ? "" : page.clean(String(at)) === String(at) ? `: it is at ${String(at)}` : "";
  const why = capped ? `its steps are so small that ${SLIDER_PRESSES_MAX} presses, the most one step makes, did not reach it; set it again to go on` : "it may move in steps that miss it, or want its handle dragged ({drag: {from, to: {target, x, y}}})";
  throw new Error(`${label} did not go to ${want}${stands}; ${why}`);
}
