/**
 * Where a turn on the SDK engine spends its time, one model call at a time.
 *
 * A step is one model message and the tool calls it made. The engine keeps
 * no log KOS can read (its session is never persisted), so the times are
 * taken from its stream as it arrives: when the model was asked (the query
 * began, or the last tool answered), when its answer began, its first words,
 * its end, and each tool call's start and length. What is left between a
 * message ending and its tool starting is the engine's own dispatch; what is
 * left between a tool answering and the next message beginning is the
 * engine's send and the model's wait together, which the stream cannot split.
 */

/** One tool call of a step. */
export interface StepTool {
  name: string;
  /** From the step being asked to the call starting, ms. */
  at: number;
  ms: number;
  /** Of that, the tool itself; the rest is KOS's gate before it and what it keeps after. Absent where the call never reached its tool. */
  ranMs?: number;
  /** The pictures it answered with, in base64 characters. */
  pictureChars?: number;
}

/** One model call and what it ran. Every time is in ms from `asked`. */
export interface StepTime {
  /** The step's place in the turn, from 1. */
  n: number;
  /** When the model was asked, epoch ms. */
  asked: number;
  /** The answer began (the provider's first event). */
  began?: number;
  /** Its first words, thought or call arrived. */
  firstToken?: number;
  /** The first tool call's arguments were whole. */
  firstCall?: number;
  /** The message ended. */
  ended?: number;
  model?: string;
  /** Prompt tokens, whole: uncached, read from the cache and written to it. */
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  tools: StepTool[];
}

/** What a model message's usage says, as the stream reports it. */
export interface StepUsage {
  model?: string;
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
}

export class StepClock {
  private step: StepTime | undefined;
  private n = 0;
  private askedAt: number;
  private inCall = false;
  private readonly running = new Map<string, { name: string; at: number }>();

  constructor(
    private readonly onStep: (step: StepTime) => void,
    private readonly now: () => number = Date.now,
  ) {
    this.askedAt = this.now();
  }

  /** The model is asked again from now: a query began. */
  asked(): void {
    this.flush();
    this.askedAt = this.now();
  }

  /** A model message began. */
  began(usage: StepUsage = {}): void {
    this.flush();
    this.n += 1;
    this.step = { n: this.n, asked: this.askedAt, began: this.now() - this.askedAt, tools: [], ...usage };
  }

  /** A piece of the message arrived. */
  token(): void {
    if (this.step && this.step.firstToken === undefined) this.step.firstToken = this.now() - this.step.asked;
  }

  /** A block of the message began: a tool call, or words. */
  blockBegan(call: boolean): void {
    this.token();
    this.inCall = call;
  }

  /** The block ended: a tool call's arguments are whole. */
  blockEnded(): void {
    if (this.inCall && this.step && this.step.firstCall === undefined) this.step.firstCall = this.now() - this.step.asked;
    this.inCall = false;
  }

  /** The message ended, with what it used. */
  ended(usage: StepUsage = {}): void {
    if (!this.step) return;
    Object.assign(this.step, usage);
    this.step.ended = this.now() - this.step.asked;
  }

  toolStarted(id: string, name: string): void {
    this.running.set(id, { name, at: this.now() });
  }

  /** A tool answered; the model is asked again once the last one running has. */
  toolEnded(id: string, pictureChars = 0, ranMs?: number): void {
    const call = this.running.get(id);
    if (!call) return;
    this.running.delete(id);
    const now = this.now();
    this.step?.tools.push({ name: call.name, at: call.at - this.step.asked, ms: now - call.at, ...(ranMs === undefined ? {} : { ranMs }), ...(pictureChars ? { pictureChars } : {}) });
    if (this.running.size === 0) this.askedAt = now;
  }

  /** The step in hand is told, once. */
  flush(): void {
    if (!this.step) return;
    const done = this.step;
    this.step = undefined;
    this.onStep(done);
  }
}
