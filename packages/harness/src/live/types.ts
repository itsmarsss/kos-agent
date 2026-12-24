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
 * owner spoke or took over, the screen was sent whole again. An act says
 * the epoch it was made in, and one made in an older epoch is not run.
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
      /** The owner said something to the session while it ran, under the turn's mark. */
      kind: "owner";
      text: string;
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
      /** Something to do: a tool of the session by name, its input, and the epoch it was decided in. */
      kind: "act";
      id: string;
      epoch: number;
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

/** A provider that can hold a live session. One file per provider; the router gives it the route's spec and its key. */
export interface LiveProvider {
  readonly name: string;
  /** Secret name under which this provider's API key is registered. */
  readonly keyName: string;
  /** True for an endpoint that may want no key at all, such as a local server. */
  readonly optionalKey?: boolean;
  open(open: LiveOpen, spec: ModelSpec, apiKey: string): Promise<LiveSession>;
}

/** An event read off a provider's stream, checked: undefined for anything that is not one. */
export function readLiveOut(v: unknown): LiveOut | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const e = v as Record<string, unknown>;
  const text = typeof e.text === "string" ? e.text : undefined;
  switch (e.kind) {
    case "act": {
      const input = e.input;
      if (typeof e.id !== "string" || !e.id || typeof e.name !== "string" || typeof e.epoch !== "number" || typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
      return { kind: "act", id: e.id, epoch: e.epoch, name: e.name, input: input as Record<string, unknown> };
    }
    case "say":
      return text === undefined ? undefined : { kind: "say", text };
    case "done":
      return text === undefined ? undefined : { kind: "done", text };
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
