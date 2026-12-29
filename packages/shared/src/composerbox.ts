/**
 * Which controls a message box shows, on every surface: one function here,
 * one in Swift, both held to packages/shared/fixtures/composer.json, which is
 * the contract. The box itself is each app's to draw.
 */

import { autoLeft, liveMode, type ChatMode } from "./chatmode.js";

/** What there is to send: nothing; words in the box by the owner's hand (a file counts); words being heard now; heard words left in the box; or heard words there that the owner has typed on. */
export type BoxWords = "none" | "typed" | "hearing" | "heard" | "edited";
/** The microphone: none on this surface, closed, open for one thing said, open until ended, or open and muted. */
export type BoxMic = "none" | "off" | "dictating" | "handsfree" | "muted";
/** `narrow` is a row the full chip has no room in; `phone` a box that is one line until there is something to send, `tight` such a box whose line has no room for Auto's bolt and time. */
export type BoxWidth = "wide" | "narrow" | "phone" | "tight";

export interface BoxState {
  words: BoxWords;
  /** A turn, or a session, that can be stopped. */
  working: boolean;
  mic: BoxMic;
  auto: boolean;
  width: BoxWidth;
}

/** `chip` is model and mode, `mode` the mode alone, `time` Auto's bolt and time on a phone's one line, `bolt` Auto's sign alone, while the microphone is open and on a tight line: each opens the one menu. `bars` and `muted` are signs, not controls. */
export type BoxLeft = "plus" | "chip" | "mode" | "time" | "cross" | "bolt" | "bars" | "muted";
/** The last is the main button; a `send` before it takes the words hands-free left in the box, where the main button is the microphone's. `mute` and `unmute` are the microphone, lit and off, while hands-free. */
export type BoxRight = "repeat" | "stop" | "send" | "mic" | "mute" | "unmute";
export type BoxControl = BoxLeft | BoxRight;

export interface BoxRow {
  /** One line has the field between left and right; two has it over them. */
  lines: 1 | 2;
  left: readonly BoxLeft[];
  right: readonly BoxRight[];
  /** The wave at the end of the first line: words in the box were heard. */
  mark: boolean;
}

export const BOX_WORDS: readonly BoxWords[] = ["none", "typed", "hearing", "heard", "edited"];
export const BOX_MICS: readonly BoxMic[] = ["none", "off", "dictating", "handsfree", "muted"];
export const BOX_WIDTHS: readonly BoxWidth[] = ["wide", "narrow", "phone", "tight"];

/** Whether a box can be so: words are being heard only by an open microphone. */
export function possibleBox({ words, mic }: Pick<BoxState, "words" | "mic">): boolean {
  return words !== "hearing" || mic === "dictating" || mic === "handsfree";
}

function chipOf({ width, auto }: BoxState, lines: 1 | 2): BoxLeft[] {
  if (lines === 1) return auto ? [width === "tight" ? "bolt" : "time"] : [];
  return [width === "narrow" || width === "tight" ? "mode" : "chip"];
}

/** Hands-free, muted or not, the button is the microphone's until the owner types: words it heard do not take it. */
function mainOf({ words, mic }: BoxState): BoxRight {
  if (mic === "none" || mic === "dictating" || words === "typed" || words === "edited" || (words === "heard" && mic === "off")) return "send";
  return mic === "off" ? "mic" : mic === "muted" ? "unmute" : "mute";
}

export function boxRow(state: BoxState): BoxRow {
  const { words, working, mic, auto, width } = state;
  const closed = mic === "off" || mic === "none";
  const lines = (width === "phone" || width === "tight") && words === "none" && closed ? 1 : 2;
  return {
    lines,
    left: closed ? ["plus", ...chipOf(state, lines)] : ["cross", ...(auto ? (["bolt"] as const) : []), mic === "muted" ? "muted" : "bars"],
    right: [...(mic === "dictating" ? (["repeat"] as const) : words === "heard" && !closed ? (["send"] as const) : []), ...(working ? (["stop"] as const) : []), mainOf(state)],
    mark: words === "heard" || words === "edited",
  };
}

/** What the chip says, the fullest first: a row shows the first that fits, whole, so a model's name is never cut and goes before Auto's sign does. `named` says whether the model is in it. */
export function boxChipWords(mode: ChatMode, now: number, model?: { name: string; brief: string }): { words: string; named: boolean }[] {
  const auto = liveMode(mode, now).mode === "auto";
  const left = autoLeft(mode, now);
  const sign = auto ? ["Auto", left].filter(Boolean).join(" ") : "Ask";
  const names = model ? [...new Set([model.name, model.brief])] : [];
  return [
    ...names.map((name) => ({ words: auto ? `${sign} · ${name}` : `${name} · ${sign}`, named: true })),
    { words: sign, named: false },
    ...(left ? [{ words: left, named: false }] : []),
  ];
}

/** How long a control that took another's place, or a new meaning, ignores a press. */
export const BOX_SETTLE_MS = 500;

const SIGNS: ReadonlySet<BoxControl> = new Set<BoxControl>(["bars", "muted"]);
/** The one chip however much of it is drawn: a press on any of them opens the same menu. */
const CHIPS: ReadonlySet<BoxControl> = new Set<BoxControl>(["chip", "mode", "time", "bolt"]);

/**
 * The controls of `now` standing where another control stood in `was`, so a
 * second press meant for that one is not theirs. Places are counted from the
 * row's outer ends, which do not move. One come into an empty place is not
 * among them: nobody was pressing there, and a Stop is never swallowed for it.
 */
export function boxNewcomers(was: Pick<BoxRow, "left" | "right">, now: Pick<BoxRow, "left" | "right">): BoxControl[] {
  const taken = (before: readonly BoxControl[], after: readonly BoxControl[]): BoxControl[] =>
    after.filter((control, i) => {
      const stood = before[i];
      return stood !== undefined && stood !== control && !(CHIPS.has(stood) && CHIPS.has(control)) && !SIGNS.has(stood) && !SIGNS.has(control);
    });
  return [...taken(was.left, now.left), ...taken([...was.right].reverse(), [...now.right].reverse())];
}
