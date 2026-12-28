/**
 * A turn's steps, as every surface draws them: one chip, and the rows it
 * opens to. `steps` in packages/shared/fixtures/chatpieces.json is the
 * contract, read by these tests and by Swift's.
 *
 * KOS.md: a call held for the owner must never look as if it ran. So a step
 * with no word beside it ran, every other end has its word, and a call that
 * waits on the owner is on no chip until it is decided: its card says it.
 */

import type { CallOutcome } from "./calloutcome.js";
import { formatDuration } from "./duration.js";

/** How a step ended when it did not simply run, as it goes to a device and as a story's line says it. */
export const STEP_ENDS = ["failed", "denied", "lapsed", "not run"] as const;
export type StepEnd = (typeof STEP_ENDS)[number];

export const STEP_WORDS: Record<StepEnd, string> = { failed: "Failed", denied: "Denied", lapsed: "Lapsed", "not run": "Not run" };

/** CSS px or points at the standard text size: the chip under a pointer and under a finger (height, type, side padding), its icon, what a finger presses, the gap to the rows; a row's height where it is only read, and where it opens under a pointer and a finger, and its type. */
export const STEPS_LOOK = {
  pointer: { height: 24, size: 12, pad: 10 },
  finger: { height: 28, size: 13, pad: 12 },
  icon: 12,
  tap: 44,
  gap: 6,
  row: { read: 32, pointer: 32, finger: 44, size: 13, fingerSize: 14 },
} as const;

export interface StepSaid {
  /** What it does or did, in words. */
  what: string;
  /** How it ended, when it did not simply run. */
  end?: StepEnd | undefined;
  running?: boolean | undefined;
  /** It waits on the owner's yes: not on the chip yet. */
  held?: boolean | undefined;
}

export type StepTone = "accent" | "muted" | "danger" | "text";

/** An end's word in its colour, on the chip and on its row alike. */
export const STEP_TONES: Record<StepEnd, StepTone> = { failed: "danger", denied: "text", lapsed: "text", "not run": "text" };

export interface StepsChip {
  /** In the accent: a step of a turn that runs. */
  lit: boolean;
  /** What it says, a dot between: the step it is on or how many, then how many of them did not end well. */
  parts: readonly { text: string; tone: StepTone }[];
}

/** The steps a chip counts and opens to: all but one that waits on the owner. */
export const stepsShown = <T extends Pick<StepSaid, "held">>(steps: readonly T[]): T[] => steps.filter((s) => !s.held);

const didNotRun = (end: StepEnd | undefined): boolean => end !== undefined && end !== "failed";

/**
 * What the chip says. Shut while the turn `runs`, the step it is on; open,
 * how many, as the rows say which. Else how many, and of those how many
 * failed or never ran: a lone step says the word itself. A failure in a turn
 * that still runs is on its row alone, as beside the step at work it would
 * read as that one's. A step that never ran is not said as the one at work.
 * Nothing for no steps.
 */
export function stepsChip(steps: readonly StepSaid[], { runs, open }: { runs: boolean; open: boolean }): StepsChip | null {
  const shown = stepsShown(steps);
  const last = shown.filter((s) => s.running).at(-1) ?? shown.at(-1);
  if (!last) return null;
  const lit = runs && !didNotRun(last.end) && (last.running === true || shown.length === steps.length);
  if (lit && !open) return { lit, parts: [{ text: last.what, tone: "accent" }] };
  const count = `${shown.length} step${shown.length === 1 ? "" : "s"}`;
  if (lit) return { lit, parts: [{ text: count, tone: "accent" }] };
  const ends = STEP_ENDS.map((end) => ({ end, n: shown.filter((s) => s.end === end).length })).filter(({ n }) => n > 0);
  return {
    lit,
    parts: [
      { text: count, tone: "muted" },
      ...ends.map(({ end, n }) => ({ text: shown.length === 1 ? STEP_WORDS[end] : `${n} ${STEP_WORDS[end].toLowerCase()}`, tone: STEP_TONES[end] })),
    ],
  };
}

/** How long a step took, as its row says it: nothing under a second, or for one kept before steps were timed. */
export const stepTime = (ms: number | undefined): string | null => (ms !== undefined && ms >= 1_000 ? formatDuration(ms) : null);

/** What is known of a call: its answer, if one came, and what became of an ask it left in the Inbox (`pendingId`). */
export interface CallKnown {
  result?: string | undefined;
  isError?: boolean | undefined;
  outcome?: CallOutcome | undefined;
  pendingId?: string | undefined;
}

/** Whether a call is only asked for, as far as is known: undecided, or approved and not yet known to have run. On no chip, as nothing more can be said of it. */
export const stepAsked = ({ pendingId, outcome }: CallKnown): boolean => pendingId !== undefined && outcome === undefined;

/** How a finished call ended, from what KOS knows of it and never from its result's words: nothing for one that ran. */
export function stepEnd({ result, isError, outcome }: CallKnown): StepEnd | undefined {
  if (outcome !== undefined && outcome !== "approved") return outcome;
  // A turn that ended without its answer never finished it.
  return isError || result === undefined ? "failed" : undefined;
}

/** A kept step's end as KOS sent it: from an older KOS only that it failed, and from a newer one a word this does not know, which is not a step that simply ran. */
export function readStepEnd(end: unknown, failed: unknown): StepEnd | undefined {
  if (typeof end === "string") return STEP_ENDS.find((e) => e === end) ?? "not run";
  return failed === true ? "failed" : undefined;
}

export interface TurnFootState {
  /** A step is at work. */
  step: boolean;
  /** KOS is saying something after its steps. */
  words: boolean;
  /** The turn waits on the owner. */
  waiting: boolean;
  /** What it waits for is on a card in the thread. */
  card: boolean;
}

/** What the running turn's foot says: never the step, which the chip says, nor an ask its card says; null draws no foot. */
export function turnFoot({ step, words, waiting, card }: TurnFootState): string | null {
  if (waiting) return card ? null : "Waiting on you";
  return step || words ? "Working" : "Thinking";
}

/**
 * The marks of a step's line in a turn's story, the text a device is sent
 * while a turn runs: `› what · how long · waited so long for you · denied
 * (done)`. The end's word stands before the closing mark, where an older app
 * draws it as it draws the time, so it says so there too.
 */
export const STEP_MARK = "› ";
/** Ends a step line that finished, however it did: apps read the lines by these marks. */
export const DONE_MARK = " (done)";
/** Ends a step line that failed. */
export const FAILED_MARK = " (failed)";
/** Said on the step a turn is held on while the owner decides. */
export const WAITING_ON_YOU = "waiting on you";

const DURATION = String.raw`(?:\d+\.\d+s|\d+s|\d+m \d{2}s|\d+h \d{2}m)`;
/** The time a step line ends with: how long it ran or has run so far, its wait for the owner, or that it waits now. */
export const STEP_LINE_TIME = new RegExp(String.raw`(?: · (?:${DURATION}(?: so far)?|${WAITING_ON_YOU}))?(?: · waited ${DURATION} for you)?$`);
/** A step line still at work: its time so far, or its wait on the owner, can still change. */
export const RUNNING_STEP = new RegExp(String.raw` · (?:${DURATION} so far|${WAITING_ON_YOU})$`);
const UNDONE = / · (denied|lapsed|not run)$/;
/** How a step line ends when the step did not simply run, for a surface that cuts its words short: the end is never cut with them. */
export const STEP_LINE_END = / · (?:denied|lapsed|not run)$| \(failed\)$/;

/** A step's own words with no mark of ours at their end, which would be read as KOS's: "Say · denied" is no denial. */
export function stepWords(said: string): string {
  // On one line: a break would start another, which could pass for a step.
  const what = said.replace(/\s+/g, " ").trim();
  const closed = / \((?:done|failed)\)$/.exec(what);
  if (closed) return stepWords(`${what.slice(0, closed.index)}, ${closed[0].slice(2, -1)}`);
  const last = what.lastIndexOf(" · ");
  const tail = what.slice(last);
  return last >= 0 && (UNDONE.test(tail) || STEP_LINE_TIME.exec(tail)?.[0]) ? stepWords(`${what.slice(0, last)}, ${what.slice(last + 3)}`) : what;
}

/** A step line's time ("1m 04s"), back in ms. */
function durationMs(words: string): number {
  const unit = { h: 3_600_000, m: 60_000, s: 1_000 };
  return [...words.matchAll(/([\d.]+)([hms])/g)].reduce((ms, [, n, u]) => ms + Number(n) * unit[u as keyof typeof unit], 0);
}

export interface StoryStep extends StepSaid {
  /** How long it took, or has run so far, when the line says. */
  time?: string;
  /** At work, how long it had run when the line was told, ms: an app counts on from there. */
  soFar?: number;
}

/** A story's step line, read. One with no closing mark is at work, or waits on the owner. */
export function readStepLine(line: string): StoryStep {
  let rest = line.startsWith(STEP_MARK) ? line.slice(STEP_MARK.length) : line;
  const failed = rest.endsWith(FAILED_MARK);
  const over = failed || rest.endsWith(DONE_MARK);
  if (over) rest = rest.slice(0, -(failed ? FAILED_MARK : DONE_MARK).length);
  const undone = over && !failed ? UNDONE.exec(rest) : null;
  if (undone) rest = rest.slice(0, undone.index);
  const tail = STEP_LINE_TIME.exec(rest);
  if (tail?.[0]) rest = rest.slice(0, tail.index);
  const held = !over && tail?.[0].startsWith(` · ${WAITING_ON_YOU}`) === true;
  const time = new RegExp(`^ · (${DURATION})`).exec(tail?.[0] ?? "")?.[1];
  return {
    what: rest,
    ...(failed ? { end: "failed" as const } : undone ? { end: undone[1] as StepEnd } : {}),
    ...(over ? {} : { running: true }),
    ...(held ? { held } : {}),
    // At work it is counted in whole seconds.
    ...(time ? (over ? { time } : { time: time.replace(/\.\d+s$/, "s"), soFar: durationMs(time) }) : {}),
  };
}

/** An ask of a running turn's, as a surface that ends its step itself keeps it: a KOS from before a step's end goes on telling a refused one as at work. */
export interface StepAsk {
  id: string;
  /** Its summary, as the card has it. */
  asked: string;
  /** The step it is for, once known: by its words, and which of the steps with those words. */
  step?: { what: string; nth: number };
  /** It left with its call not run. */
  end?: "denied" | "lapsed";
}

/** The steps an ask is known by, each with which it is of those with its words. */
const placed = (steps: readonly StoryStep[]): (StoryStep & { nth: number })[] => steps.map((s, i) => ({ ...s, nth: steps.slice(0, i).filter((o) => o.what === s.what).length }));
const isStep = (ask: StepAsk, s: { what: string; nth: number }): boolean => ask.step?.what === s.what && ask.step.nth === s.nth;

/** An ask come in, or back: no longer refused, and of the step it was. */
export function askCame(asks: readonly StepAsk[], id: string, asked: string): StepAsk[] {
  const step = asks.find((a) => a.id === id)?.step;
  return [...asks.filter((a) => a.id !== id), { id, asked, ...(step ? { step } : {}) }];
}

/** An ask that left: its step ended so, or, said yes to or its step never known, forgotten. */
export function askLeft(asks: readonly StepAsk[], id: string, end?: StepAsk["end"]): StepAsk[] {
  return asks.flatMap((a) => (a.id !== id ? [a] : end && a.step ? [{ ...a, end }] : []));
}

/**
 * Each ask tied to its step while that waits on the owner, and never after:
 * the one step held by its words, or the only one held when nothing else is
 * asked. Two alike are not told apart, so neither is tied. A story cut at its
 * start has lost count of its steps, and ties none.
 */
export function tieAsks(steps: readonly StoryStep[], asks: readonly StepAsk[], cut = false): StepAsk[] {
  if (cut) return asks.map(({ step: _lost, ...a }) => a);
  const free = placed(steps).filter((s) => s.held && !asks.some((a) => isStep(a, s)));
  const untied = asks.filter((a) => !a.step);
  return asks.map((a) => {
    if (a.step) return a;
    const like = free.filter((s) => stepWords(s.what) === stepWords(a.asked));
    const rivals = like.length ? untied.filter((o) => stepWords(o.asked) === stepWords(a.asked)) : untied;
    const [step, other] = like.length ? like : free;
    return step && !other && rivals.length === 1 ? { ...a, step: { what: step.what, nth: step.nth } } : a;
  });
}

/** A story's steps, each whose ask was refused ended so. One KOS closed itself stands as KOS has it. */
export function endUndone(steps: readonly StoryStep[], asks: readonly StepAsk[]): StoryStep[] {
  return placed(steps).map(({ nth, ...s }) => {
    const end = s.running ? asks.find((a) => isStep(a, { what: s.what, nth }))?.end : undefined;
    return end ? { what: s.what, end } : s;
  });
}
