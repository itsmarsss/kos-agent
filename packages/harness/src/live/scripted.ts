import { NOT_RUN_PREFIX } from "@kos/shared";

import { Channel } from "./channel.js";
import { LIVE_OUT_MAX, type LiveIn, type LiveOpen, type LiveOut, type LiveProvider, type LiveSession } from "./types.js";

/**
 * A live provider that runs no model: it replays a script. For the tests,
 * the bench and the demo, where what is measured is KOS's own plumbing. It
 * can be made slow (`latencyMs` before each thing it says, `acceptMs` to
 * take each thing it is sent) and can misbehave (`raw`, `fail`, `stall`,
 * an act in a stale epoch or with no wait for the one before).
 *
 * It is also the smallest adapter there is, so it shows the shape of one
 * (types.ts, LiveProvider; it passes live/conformance.fixture.ts): a
 * bounded channel out; `send` that resolves when the event is taken; on
 * each act the epoch and the screen it had read when it began the act; an
 * act it was still "writing" (its latency) dropped and decided again when
 * a newer epoch goes in; an act answered "not run" decided again once it
 * has read what was sent since; everything let go when the signal aborts.
 */

export type ScriptStep =
  /**
   * An act, and by default a wait for its result. `wait: false` goes straight on; `epoch` pins the epoch it claims.
   * `find` names its control by words of its line on the screen as streamed (`button "Next"`): its ref goes in as `ref`.
   * Of several that fit it means the last listed, or the one at `nth` (0 the first).
   */
  | { act: string; input: Record<string, unknown>; wait?: false; epoch?: number; id?: string; find?: string; nth?: number }
  | { say: string }
  | { look: true }
  | { alive: true }
  /** Tokens to report: in, out. */
  | { usage: [number, number] }
  /** Wait for the next event of a kind that was not yet waited for, whose text holds `has` when given. */
  | { until: "screen" | "owner" | "result" | "paused" | "resumed"; has?: string }
  | { sleep: number }
  | { done: string }
  /** Put this on the stream as it is, whatever it is. */
  | { raw: unknown }
  /** The stream fails with this message. */
  | { fail: string }
  /** Say nothing more, and do not end. */
  | { stall: true };

export interface Script {
  /** Words of the owner's this script answers to, any case; one with none answers to anything. */
  when?: string;
  steps: ScriptStep[];
}

export interface ScriptedOptions {
  /** How long before each thing it says, ms: the model's latency, stood in for. */
  latencyMs?: number;
  /** How long it takes to accept each event it is sent, ms. */
  acceptMs?: number;
  /** Opening fails with this message. */
  openFails?: string;
}

export const SCRIPTED_PROVIDER = "scripted";

export class ScriptedLiveProvider implements LiveProvider {
  readonly name = SCRIPTED_PROVIDER;
  readonly keyName = SCRIPTED_PROVIDER;
  readonly optionalKey = true;
  endpoint(): string {
    return "in-process";
  }
  /** Every session opened, oldest first, for a test to read what each was sent. */
  readonly sessions: ScriptedSession[] = [];

  constructor(
    private readonly scripts: (Script | { when?: string; steps: AsyncIterable<ScriptStep> })[],
    private readonly options: ScriptedOptions = {},
  ) {}

  async open(open: LiveOpen): Promise<LiveSession> {
    if (this.options.openFails) throw new Error(this.options.openFails);
    const task = open.task.toLowerCase();
    const script = this.scripts.find((s) => s.when === undefined || task.includes(s.when.toLowerCase()));
    if (!script) throw new Error("the scripted provider has no script for this task");
    const session = new ScriptedSession(script.steps, open, this.options);
    this.sessions.push(session);
    return session;
  }
}

export class ScriptedSession implements LiveSession {
  /** Everything it was sent, in the order it took it. */
  readonly received: LiveIn[] = [];
  private readonly out = new Channel<LiveOut>(4);
  private readonly stop = new AbortController();
  private epoch = 0;
  /** How far `until` has read in `received`. */
  private cursor = 0;
  private arrived: (() => void) | undefined;
  private acts = 0;
  /** The last screen event it was sent. */
  private seq = 0;
  /** How many acts it dropped part way because something newer went in. */
  cancelled = 0;
  /** The controls on the screen as it was last sent, by ref: each one's line. */
  private readonly lines = new Map<string, string>();

  constructor(
    steps: Iterable<ScriptStep> | AsyncIterable<ScriptStep>,
    readonly open: LiveOpen,
    private readonly options: ScriptedOptions,
  ) {
    open.signal.addEventListener("abort", () => this.close(), { once: true });
    if (open.signal.aborted) this.close();
    void this.play(steps).then(
      () => this.out.close(),
      (err: unknown) => this.out.close(err instanceof Error ? err : new Error(String(err))),
    );
  }

  /** How many events it holds that have not been read. */
  get unread(): number {
    return this.out.size;
  }

  get events(): AsyncIterable<LiveOut> {
    return this.out;
  }

  async send(event: LiveIn): Promise<void> {
    if (this.options.acceptMs) await this.sleep(this.options.acceptMs);
    if (this.stop.signal.aborted) return;
    this.received.push(event);
    if (event.kind === "screen") {
      this.seq = event.seq;
      this.read(event.text, event.full);
    }
    this.epoch = Math.max(this.epoch, event.epoch);
    const arrived = this.arrived;
    this.arrived = undefined;
    arrived?.();
  }

  close(): void {
    this.stop.abort();
    this.out.close();
    this.arrived?.();
  }

  /** Keep the screen's controls as its events list them: a whole screen replaces them, a change adds, rewrites and removes. */
  private read(text: string, full: boolean): void {
    if (full) this.lines.clear();
    for (const line of text.split("\n")) {
      const m = /^\s*([+~-] )?(.*) @(e\d+)(?: \(in the .*\))?$/.exec(line);
      if (!m) continue;
      if (m[1] === "- ") this.lines.delete(m[3]!);
      else this.lines.set(m[3]!, m[2]!);
    }
  }

  /** The ref of the control whose line holds `words`: the one at `nth` of those listed, else the last, as the newest is what a step means. */
  private refOf(words: string, nth = -1): string {
    const found = [...this.lines].filter(([, line]) => line.includes(words)).at(nth);
    if (!found) throw new Error(`the script looked for ${words} on the screen, and it is not there`);
    return `@${found[0]}`;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        this.stop.signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.stop.signal.addEventListener("abort", done, { once: true });
      if (this.stop.signal.aborted) done();
    });
  }

  private async say(event: LiveOut): Promise<void> {
    if (this.options.latencyMs) await this.sleep(this.options.latencyMs);
    if (!this.stop.signal.aborted) await this.out.push(event);
  }

  /** The first event not yet waited for that fits; resolves undefined once the session is closed. */
  private async next(fits: (e: LiveIn) => boolean): Promise<LiveIn | undefined> {
    for (;;) {
      while (this.cursor < this.received.length) {
        const event = this.received[this.cursor++]!;
        if (fits(event)) return event;
      }
      if (this.stop.signal.aborted) return undefined;
      await new Promise<void>((arrived) => {
        this.arrived = arrived;
      });
    }
  }

  private async play(steps: Iterable<ScriptStep> | AsyncIterable<ScriptStep>): Promise<void> {
    for await (const step of steps) {
      if (this.stop.signal.aborted) return;
      if ("act" in step) {
        await this.act(step);
      } else if ("say" in step) {
        // In pieces no bigger than one event may be.
        for (let at = 0; at < step.say.length; at += LIVE_OUT_MAX.say) await this.say({ kind: "say", text: step.say.slice(at, at + LIVE_OUT_MAX.say) });
      }
      else if ("look" in step) await this.say({ kind: "look" });
      else if ("alive" in step) await this.say({ kind: "alive" });
      else if ("usage" in step) await this.say({ kind: "usage", inputTokens: step.usage[0], outputTokens: step.usage[1] });
      else if ("until" in step) await this.next((e) => e.kind === step.until && (step.has === undefined || ("text" in e ? e.text : "content" in e ? e.content : "").includes(step.has)));
      else if ("sleep" in step) await this.sleep(step.sleep);
      else if ("done" in step) {
        await this.say({ kind: "done", text: step.done });
        return;
      } else if ("raw" in step) await this.say(step.raw as LiveOut);
      else if ("fail" in step) throw new Error(step.fail);
      else if ("stall" in step) await new Promise<void>((resolve) => this.stop.signal.addEventListener("abort", () => resolve(), { once: true }));
    }
  }

  /**
   * One act of the script, as a model makes one: decided on what it has
   * read (its epoch, its screen), written over its latency, and dropped and
   * decided again if something newer goes in meanwhile or KOS answers that
   * it was not run. A step that pins its `epoch` or does not wait is sent
   * once, as written: that is the script misbehaving on purpose.
   */
  private async act(step: Extract<ScriptStep, { act: string }>): Promise<void> {
    for (let tries = 0; tries < ACT_TRIES && !this.stop.signal.aborted; tries += 1) {
      const id = tries === 0 && step.id ? step.id : `act_${++this.acts}`;
      const epoch = step.epoch ?? this.epoch;
      const seq = this.seq;
      const input = step.find === undefined ? step.input : { ...step.input, ref: this.refOf(step.find, step.nth) };
      if (this.options.latencyMs) await this.sleep(this.options.latencyMs);
      if (step.epoch === undefined && this.epoch !== epoch) {
        this.cancelled += 1;
        continue;
      }
      if (!this.stop.signal.aborted) await this.out.push({ kind: "act", id, epoch, seq, name: step.act, input });
      if (step.wait === false || step.epoch !== undefined) return;
      const result = await this.result(id);
      if (!result?.content.startsWith(NOT_RUN_PREFIX) || result.isError) return;
      // Not run: read whatever was sent since, then decide again.
      if (this.received.at(-1) === result) await this.wake(RETRY_MS);
    }
  }

  /** Until something is sent, or `ms` at most. */
  private wake(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.arrived = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  /** The result of the act `id`, once it has been sent, wherever `until` has read to; undefined if the session closed first. */
  private async result(id: string): Promise<Extract<LiveIn, { kind: "result" }> | undefined> {
    for (;;) {
      const found = this.received.find((e): e is Extract<LiveIn, { kind: "result" }> => e.kind === "result" && e.id === id);
      if (found || this.stop.signal.aborted) return found;
      await new Promise<void>((arrived) => {
        this.arrived = arrived;
      });
    }
  }
}

/** How many times one act of a script is decided again before the script goes on. */
const ACT_TRIES = 6;
/** How long a script waits for something new before deciding an act again. */
const RETRY_MS = 250;

const STEP_KEYS = ["act", "say", "look", "alive", "usage", "until", "sleep", "done", "raw", "fail", "stall"];

/** Scripts as a file gives them: a list of `{when?, steps}`; anything else is refused with what is wrong. */
export function readScripts(raw: unknown): Script[] {
  if (!Array.isArray(raw)) throw new Error("a live script file is a list of {when, steps}");
  return raw.map((s: unknown, i) => {
    const script = s as { when?: unknown; steps?: unknown };
    if (typeof s !== "object" || s === null || !Array.isArray(script.steps)) throw new Error(`script ${i + 1} has no steps`);
    for (const step of script.steps as unknown[]) {
      if (typeof step !== "object" || step === null || !STEP_KEYS.some((k) => k in step)) throw new Error(`script ${i + 1} has a step that is none of: ${STEP_KEYS.join(", ")}`);
    }
    return { ...(typeof script.when === "string" ? { when: script.when } : {}), steps: script.steps as ScriptStep[] };
  });
}
