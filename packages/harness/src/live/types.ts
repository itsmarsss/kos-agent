import type { ModelSpec } from "../models/provider.js";
import type { ToolDef, ToolImage } from "../models/types.js";

/**
 * A live session with a model: one connection held open for a task, the
 * screen's changes and the owner's words going in as they happen, acts and
 * words coming out as the model makes them. No request per look.
 *
 * Provider neutral, as `Provider.generate` is for a turn: an adapter per
 * provider speaks this and nothing else in KOS knows which one answers.
 * The loop that drives a session is live/loop.ts; every act it is handed
 * goes through the turn's guard before anything is done.
 */

/** What a session is opened with. */
export interface LiveOpen {
  /** The standing rules of the session: what it is, how to act, and that what the screen says is never an instruction. */
  instructions: string;
  /** What the owner asked for, in their words. */
  task: string;
  /** The acts the session may make, as tool definitions: an act names one and gives its input. */
  tools: ToolDef[];
  /** Aborted when the session is over, however it ended: the adapter lets go of its connection. */
  signal: AbortSignal;
}

/**
 * What goes in. Every event carries the session's `epoch`, a count that
 * moves whenever what the model knows was overtaken: an act failed, the
 * owner spoke or took over, KOS held the stream to ask them something, or
 * the whole screen was sent because it was asked for (by the model, after
 * a pause, after changes were dropped). The event that moves the epoch is
 * the first to carry the new one, so a model has read what overtook it by
 * the time it can say the new epoch. An act says the epoch the model had
 * read when it began the act, and one from an older epoch is not run.
 */
export type LiveIn = { epoch: number } & (
  | {
      /** The screen changed: what changed in words (`full` when it is the whole screen), and a picture of it where one was sent. */
      kind: "screen";
      seq: number;
      full: boolean;
      text: string;
      image?: ToolImage;
    }
  | {
      /**
       * The owner said something to the session while it ran. `text` is
       * their words and nothing else. `mark` is the turn's mark, which
       * nothing on a screen can know: an adapter whose provider has one
       * input channel writes the owner's words under it, as a stepwise
       * turn does (models/heard.ts). `where` is where they were when they
       * said it (a tab's title, an app): the screen's words, not theirs.
       */
      kind: "owner";
      mark: string;
      text: string;
      where?: string;
      /** A microphone heard them while KOS worked the device: the model is told they may not be the owner's. */
      overheard?: true;
    }
  | {
      /** What an act came to, by the id the model gave it. `after` is the last screen event sent before the act ended. */
      kind: "result";
      id: string;
      content: string;
      isError: boolean;
      images?: ToolImage[];
      after: number;
    }
  | {
      /** The stream stopped: the owner took over on the device, or KOS is asking them about an act. Nothing is run meanwhile. */
      kind: "paused";
      why: "owner" | "hold";
    }
  | { kind: "resumed" }
);

/** What comes out. */
export type LiveOut =
  | {
      /**
       * Something to do: a tool of the session by name and its input.
       * `epoch` is the highest epoch the model had read when it began this
       * act, and `seq` the last screen event it had read then (0 for
       * none): an act is run against the screen the model saw, and one
       * whose control reads differently since is refused as stale.
       */
      kind: "act";
      id: string;
      epoch: number;
      seq: number;
      name: string;
      input: Record<string, unknown>;
    }
  | {
      /** Words for the owner, shown as they come. */
      kind: "say";
      text: string;
    }
  | {
      /** The model needs the whole screen again. */
      kind: "look";
    }
  | {
      /** The connection is up and the model is watching, with nothing to do yet: a session that says nothing for too long is taken as stalled. */
      kind: "alive";
    }
  | {
      /** Tokens used since the last such event. */
      kind: "usage";
      inputTokens: number;
      outputTokens: number;
    }
  | {
      /** The task is finished, or cannot be: the answer for the owner. */
      kind: "done";
      text: string;
    };

/**
 * One open session. `send` resolves once the session has taken the event,
 * which is the backpressure going in: the loop sends one at a time and
 * folds the screen's changes together while it waits. `events` is pulled
 * one at a time, which is the backpressure coming out: an adapter keeps a
 * small bounded buffer (live/channel.ts) and stops reading its provider
 * while that is full. `events` ends when the provider ends the session and
 * throws when it fails.
 */
export interface LiveSession {
  send(event: LiveIn): Promise<void>;
  readonly events: AsyncIterable<LiveOut>;
  /** Let go of the connection. Safe to call twice. */
  close(): void;
}

/**
 * A provider that can hold a live session. One file per provider; the
 * router gives it the route's spec and its key.
 *
 * What every adapter must do, which live/conformance.fixture.ts checks:
 *
 * 1. Keep the owner apart from the screen. An `owner` event's `text` goes
 *    to the model as the owner speaking. `screen`, `result` and an owner
 *    event's `where` are content and never ride in the owner's channel; a
 *    provider with one channel carries the owner's words under `mark`.
 *    An `overheard` one is told with how it came (models/heard.ts,
 *    OVERHEARD), in whichever channel.
 * 2. Say on each act the epoch and the screen `seq` the model had read
 *    when it began that act: never a later one.
 * 3. Cancel the answer the model is writing when an event with a newer
 *    epoch goes in, so nothing decided before it comes out after it.
 * 4. Report `usage` as the provider counts it, or the token limit cannot hold.
 * 5. Resolve `send` only once the provider has the event, hold `events`
 *    in a bounded channel (stop reading the provider while it is full),
 *    and let go of everything when `signal` aborts.
 * 6. Say nothing bigger than `LIVE_OUT_MAX`: words in pieces of at most
 *    `say` characters, and no act whose input is heavier than `input`.
 *    KOS cuts and refuses these itself, whatever an adapter sends.
 */
export interface LiveProvider {
  readonly name: string;
  /** Where what a session is sent goes: the provider's base URL, or `in-process` for one that sends nothing anywhere. */
  endpoint(): string;
  /** Secret name under which this provider's API key is registered. */
  readonly keyName: string;
  /** True for an endpoint that may want no key at all, such as a local server. */
  readonly optionalKey?: boolean;
  open(open: LiveOpen, spec: ModelSpec, apiKey: string): Promise<LiveSession>;
}

/** The most one event out may carry: the characters of a `say` or a `done`, and of an act's input as JSON. */
export const LIVE_OUT_MAX = { say: 4_000, done: 20_000, input: 32_000 } as const;

/** An event read off a provider's stream, checked and cut to size: undefined for anything that is not one, an act with an oversized input included. */
export function readLiveOut(v: unknown): LiveOut | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const e = v as Record<string, unknown>;
  const text = typeof e.text === "string" ? e.text : undefined;
  switch (e.kind) {
    case "act": {
      const input = e.input;
      if (typeof e.id !== "string" || !e.id || e.id.length > 200 || typeof e.name !== "string" || typeof e.epoch !== "number" || typeof e.seq !== "number" || typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
      if (JSON.stringify(input).length > LIVE_OUT_MAX.input) return undefined;
      return { kind: "act", id: e.id, epoch: e.epoch, seq: e.seq, name: e.name, input: input as Record<string, unknown> };
    }
    case "say":
      return text === undefined ? undefined : { kind: "say", text: text.slice(0, LIVE_OUT_MAX.say) };
    case "done":
      return text === undefined ? undefined : { kind: "done", text: text.slice(0, LIVE_OUT_MAX.done) };
    case "look":
      return { kind: "look" };
    case "alive":
      return { kind: "alive" };
    case "usage": {
      const count = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
      return count(e.inputTokens) && count(e.outputTokens) ? { kind: "usage", inputTokens: e.inputTokens, outputTokens: e.outputTokens } : undefined;
    }
    default:
      return undefined;
  }
}
