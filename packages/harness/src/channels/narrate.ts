import { DONE_MARK, FAILED_MARK, STEP_LINE_END, STEP_LINE_TIME, STEP_MARK, stepAsked, stepEnd, stepWords, WAITING_ON_YOU, type StepEnd } from "@kos/shared";

import type { ProgressEvent } from "../kernel/progress.js";

/**
 * The story of a turn so far, told from its progress events.
 *
 * A surface that can edit one message in place can show the owner what
 * the agent is doing as it does it: the sentences it says between steps,
 * and the steps themselves. The point is order. An approval card that
 * lands with nothing before it is a prompt to click yes blind; the same
 * card after "I'll clear the build folder so the rebuild is clean" is a
 * decision. Surface-neutral: a step is a line that starts with "› ", and
 * the surface draws it how it likes.
 */

/** The step a turn carried on in a fresh query takes first: a look at the screen again. */
export const LOOKING_AGAIN = "Looking again";
/** How long, as a step line says it: "0.4s", "12s", "2m 05s", "1h 02m". */
export function durationWords(ms: number): string {
  if (ms < 10_000) return `${Math.max(0.1, Math.round(ms / 100) / 10).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

/** A step line as what it did, when, and how it ended when it did not simply run: like steps fold whatever each took, one that failed or never ran stays apart. */
export function stepParts(line: string): { what: string; time: string; end: string } {
  const end = STEP_LINE_END.exec(line)?.[0] ?? "";
  const bare = line.slice(0, line.length - end.length);
  const m = STEP_LINE_TIME.exec(bare);
  return { what: m?.[0] ? bare.slice(0, m.index) : bare, time: m?.[0] ?? "", end };
}

interface Step {
  summary: string;
  tool: string;
  /** The call's own id, where the engine gave one. */
  id?: string | undefined;
  /** It waits on the owner's yes. */
  held?: boolean;
  /** When it began, epoch ms. */
  startedAt: number;
  /** How long it ran, once it ended. */
  ms?: number;
  waitedMs?: number;
  /** How it ended, when it did not simply run. */
  how?: StepEnd;
}

export class TurnNarrator {
  /** Paragraphs and steps, oldest first: a step's line is drawn from its record. */
  private readonly lines: (string | Step)[] = [];
  /** What the model has said since the last step, still arriving. */
  private saying = "";
  private steps = 0;
  /** The steps still running, oldest first; a look again has no tool and ends at the next step. */
  private running: Step[] = [];
  /** The turn is held on the owner's decision. */
  private held = false;
  /** The newest picture a step took, by frame id. */
  private frame: number | undefined;

  constructor(private readonly now: () => number = Date.now) {}

  /** Take an event in; true when what would be shown has changed. */
  take(event: ProgressEvent): boolean {
    switch (event.kind) {
      case "delta":
        if (event.of !== "text") return false;
        this.saying += event.text;
        return event.text.trim().length > 0;
      case "tool-start":
        this.held = false;
        this.end("");
        this.step(event.summary, event.tool, event.at, event.toolUseId);
        return true;
      case "tool-held": {
        this.held = false;
        const step = this.running[this.runs(event)];
        if (!step || (step.held ?? false) === event.held) return false;
        step.held = event.held;
        return true;
      }
      case "tool-end":
        this.held = false;
        return this.end(event.tool, event);
      case "fresh":
        this.end("");
        this.step(LOOKING_AGAIN, "");
        return true;
      case "frame":
        if (this.frame === event.frameId) return false;
        this.frame = event.frameId;
        return true;
      case "turn-end":
        // What is being said as the turn ends is the answer, and the answer
        // is a message of its own. Flushed into the lines it was read twice:
        // once in the story, once as the reply under it.
        return false;
      default:
        return false;
    }
  }

  /** Nothing is worth a message until the turn has taken a step. */
  worthShowing(): boolean {
    return this.steps > 0;
  }

  /** Whether a step is at work, so its time so far is worth redrawing. */
  ticking(): boolean {
    return !this.held && this.running.some((s) => s.tool !== "" && !s.held);
  }

  /** The turn is held on the owner's decision: its running step says so until the next event. */
  waiting(): void {
    this.held = true;
  }

  /** The newest picture a step took, by frame id. */
  picture(): number | undefined {
    return this.frame;
  }

  /** The story, with what is being said now at its end; the tail when it runs long. */
  render(max = 1800): string {
    return storyTail([...this.drawn(), ...(this.saying.trim() ? [this.saying.trim()] : [])].join("\n"), max);
  }

  /**
   * The story up to its last step, for when the turn is over. What came
   * after the last step is the answer, and the answer is a message of its
   * own; left in, it would be read twice.
   */
  renderSteps(max = 1800): string {
    return storyTail(this.drawn().join("\n"), max);
  }

  private drawn(): string[] {
    return this.lines.map((l) => (typeof l === "string" ? l : this.stepLine(l)));
  }

  /** A step as its line: what it does, then how long it took or has taken, and its wait for the owner. */
  private stepLine(step: Step): string {
    const head = `${STEP_MARK}${stepWords(step.summary)}`;
    if (step.ms === undefined) {
      if (step.held || (this.held && step.tool !== "")) return `${head} · ${WAITING_ON_YOU}`;
      const so = this.now() - step.startedAt;
      return so >= 1000 && step.tool !== "" ? `${head} · ${durationWords(so)} so far` : head;
    }
    // Under a second is not worth saying; a wait for the owner always is.
    const took = step.tool !== "" && step.ms >= 1000 ? ` · ${durationWords(step.ms)}` : "";
    const waited = step.waitedMs !== undefined && step.waitedMs >= 1000 ? ` · waited ${durationWords(step.waitedMs)} for you` : "";
    if (step.how === "failed") return `${head}${took}${waited}${FAILED_MARK}`;
    // One that never ran took no time, and says so.
    return `${head}${step.how ? "" : took}${waited}${step.how ? ` · ${step.how}` : ""}${DONE_MARK}`;
  }

  private step(summary: string, tool: string, at?: number, id?: string): void {
    this.flush();
    const step: Step = { summary, tool, id, startedAt: at ?? this.now() };
    this.running.push(step);
    this.lines.push(step);
    this.steps += 1;
  }

  /** Where the running step a call's event is about stands: by its id, else the latest of its tool; -1 when none is. */
  private runs({ tool, toolUseId }: { tool: string; toolUseId?: string }): number {
    const own = toolUseId === undefined ? -1 : this.running.findIndex((s) => s.id === toolUseId);
    if (own >= 0) return own;
    return this.running.reduce((at, s, i) => (s.tool === tool && (toolUseId === undefined || s.id === undefined) ? i : at), -1);
  }

  /** The running step it is about, ended; false when none was running. */
  private end(tool: string, event?: Extract<ProgressEvent, { kind: "tool-end" }>): boolean {
    const i = this.runs(event ?? { tool });
    if (i < 0) return false;
    const step = this.running.splice(i, 1)[0]!;
    // Left in the Inbox: it waits still, and the turn goes on without it.
    if (event && stepAsked(event)) {
      step.held = true;
      return true;
    }
    // How long it ran, without the wait for the owner's yes.
    step.ms = event?.ms ?? Math.max(0, this.now() - step.startedAt - (event?.waitedMs ?? 0));
    if (event?.waitedMs !== undefined) step.waitedMs = event.waitedMs;
    const how = event && stepEnd({ ...event, result: event.result ?? "" });
    if (how) step.how = how;
    return true;
  }

  private flush(): void {
    const said = this.saying.trim();
    if (said) this.lines.push(said);
    this.saying = "";
  }
}

/** The end of a story too long for its surface, after a "…", from a whole line where one is near. */
export function storyTail(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  const atLine = cut.indexOf("\n");
  return `…${atLine > 0 && atLine < 120 ? cut.slice(atLine + 1) : cut}`;
}

/** How many step lines a short story keeps; the ones before are counted. */
const KEEP_STEPS = 8;
/** A step line longer than this is cut, so eight of them stay well inside a message. */
const STEP_LINE_MAX = 160;

/**
 * A story short enough to read at a glance, for a surface that redraws one
 * message: a run of the same step is one line with "×N", a step that runs
 * long is cut, and only the last few steps are kept, the ones before
 * counted where they were. The agent's own words are all kept, wherever
 * they fall: "I'm going to delete the old builds" is the line the owner
 * most needs, and steps are what fold and cap, not what was said. A story
 * that came already cut ("…") counts its earlier steps as at least so many.
 */
export function shortStory(story: string, keep = KEEP_STEPS): string {
  const cut = story.startsWith("…");
  const lines: { text: string; time: string; end: string; times: number; step: boolean }[] = [];
  for (const told of (cut ? story.slice(1) : story).split("\n")) {
    // A line redrawn as one message has no room for which steps finished: the last one is the one at work.
    const line = told.startsWith(STEP_MARK) && told.endsWith(DONE_MARK) ? told.slice(0, -DONE_MARK.length) : told;
    // Folded on what the step did, its whole line before any of it is cut
    // (two fills that share their first hundred and sixty characters are two
    // fills), whatever each took: the time shown is the last one's.
    const step = line.startsWith(STEP_MARK);
    const { what, time, end } = step ? stepParts(line) : { what: line, time: "", end: "" };
    const last = lines[lines.length - 1];
    if (last && step && last.step && last.text === what && last.end === end) {
      last.times += 1;
      last.time = time;
    } else lines.push({ text: what, time, end, times: 1, step });
  }
  const steps = lines.filter((l) => l.step);
  const first = steps.length > keep ? lines.indexOf(steps[steps.length - keep]!) : 0;
  const out: string[] = [];
  let dropped = 0;
  // Before a story that came cut there were steps nobody counted.
  let uncounted = cut;
  const count = (): void => {
    if (dropped || uncounted) {
      const n = dropped ? `${dropped}${uncounted ? "+" : ""} earlier step${dropped === 1 && !uncounted ? "" : "s"}` : "Earlier steps";
      out.push(`${STEP_MARK}${n}`);
    }
    dropped = 0;
    uncounted = false;
  };
  for (const [i, l] of lines.entries()) {
    if (i < first && l.step) {
      dropped += l.times;
      continue;
    }
    count();
    const text = l.step && l.text.length > STEP_LINE_MAX ? `${l.text.slice(0, STEP_LINE_MAX - 1)}…` : l.text;
    out.push(`${l.times > 1 ? `${text} ×${l.times}` : text}${l.time}${l.end}`);
  }
  count();
  return out.join("\n");
}
