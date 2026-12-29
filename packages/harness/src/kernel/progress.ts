import type { CallOutcome, ChatTokens } from "@kos/shared";

import type { MessageOrigin } from "../models/types.js";
import { scrubDeep } from "../secrets/scrub.js";

/**
 * What a turn is doing, while it does it.
 *
 * A turn takes tens of seconds and several tool calls, and the only thing the
 * reader saw for all of it was the word "thinking". These events say which
 * step it is on, so the wait is legible rather than a guess about whether
 * anything is happening at all.
 *
 * Deliberately not token streaming: the useful signal in an agent turn is the
 * work, not the prose, and the work is what a reader is waiting on.
 */

/** One conversation a turn is waiting on, when it asked several at once. */
export interface CongregationMember {
  id: string;
  title: string;
  status: "working" | "done" | "failed";
}

export type ProgressEvent =
  | {
      kind: "turn-start";
      conversationId: string;
      /**
       * The owner's words, when the turn came in from somewhere other than
       * the page showing it: a Discord message showed on the dashboard as a
       * spinner with nothing above it until the turn ended.
       */
      said?: string;
      /** Where they came from, as the transcript will say it. */
      origin?: MessageOrigin;
      /** The files that came with the words, already kept, so the page can show them at once. */
      files?: { name: string; path: string }[];
      /** The surface those words came in on. */
      from?: string;
      /** The waiting row those words were, when they waited behind another turn. */
      pendingId?: number;
      /** The id they were sent with, under who sent them. */
      mid?: string;
      /** When it began, epoch ms; stamped by the bus when the sender leaves it out. */
      at?: number;
    }
  | {
      /** The chat went back to one of the owner's messages, or is a copy that does: what stands there now, said again, is in it, and what followed is not. */
      kind: "rewound";
      conversationId: string;
      /** The id it was sent again with, under who sent it. */
      mid?: string;
    }
  | {
      kind: "tool-start";
      conversationId: string;
      tool: string;
      summary: string;
      /** What it was called with, so a live call can be opened like a finished one. */
      input?: Record<string, unknown>;
      /**
       * A browser step that works in the owner's own Chrome, not KOS's: a
       * surface showing KOS's browser has nothing of this step to show.
       */
      yours?: true;
      /** When it began, epoch ms, so a surface can count how long it runs. */
      at?: number;
      /** The model's id for the call: which of two of one tool, side by side, an end or a wait is about. */
      toolUseId?: string;
    }
  | {
      /** A call waits on the owner's yes, or no longer does: until it is decided it is no step of the turn's, and its card says it. */
      kind: "tool-held";
      conversationId: string;
      tool: string;
      held: boolean;
      toolUseId?: string;
    }
  | {
      kind: "tool-end";
      conversationId: string;
      tool: string;
      isError: boolean;
      /** What came back, capped. Absent when there was nothing to show. */
      result?: string;
      /** How long it ran, ms, not counting the wait for the owner's yes. */
      ms?: number;
      /** How long it waited on the owner's yes, ms, when it asked. */
      waitedMs?: number;
      /** How it ended when it never reached its tool, as the guard knows it. */
      outcome?: CallOutcome;
      /** The ask it left in the Inbox, undecided as this is told. */
      pendingId?: string;
      toolUseId?: string;
    }
  | {
      /** A piece of the answer, or of the model's own account of its thinking. */
      kind: "delta";
      conversationId: string;
      of: "reasoning" | "text";
      text: string;
    }
  | {
      /**
       * Something finished on its own, after the turn that started it ended.
       * Shown where a command's answer is shown: it is news, not part of the
       * conversation.
       */
      kind: "note";
      conversationId: string;
      text: string;
    }
  | {
      /**
       * Who a turn is waiting on, when it asked several conversations at
       * once. Sent as the fan-out starts and again each time a member
       * settles, so the roster on screen always says who is still working.
       */
      kind: "congregation";
      conversationId: string;
      members: CongregationMember[];
    }
  | {
      /**
       * A picture of what a step saw (a tab, a screen), kept as a frame:
       * every surface that shows the turn shows it under that step. `site`
       * is the host of the page a browser frame shows, so a surface can
       * leave out a site the owner hid there; a screen's frame has none.
       */
      kind: "frame";
      conversationId: string;
      tool: string;
      frameId: number;
      toolUseId?: string;
      site?: string;
    }
  | {
      /**
       * Words said to the chat while its turn ran, heard by that turn at
       * its last step: a surface that shows the chat elsewhere shows them
       * where they were heard. `from` is the surface they were said on.
       */
      kind: "heard";
      conversationId: string;
      said: string;
      /** The id they were sent with, under who sent them. */
      mid?: string;
      /** The waiting row the words were, so a surface showing it queued knows it is taken. */
      pendingId?: number;
      from?: string;
    }
  | {
      /**
       * The turn carries on in a fresh query, its pictures full: it looks
       * at the screen again before its next step, which takes a moment.
       */
      kind: "fresh";
      conversationId: string;
    }
  | {
      /**
       * The chat has a new title: named by KOS as its first turn started, or
       * renamed by the owner. Not part of any turn, and never replayed: a
       * reader arriving later reads the title with the chat.
       */
      kind: "renamed";
      conversationId: string;
      title: string;
    }
  | {
      /** KOS put the chat away (quickchats.ts): the list of chats changed. No part of a turn, and never replayed. */
      kind: "archived";
      conversationId: string;
    }
  | {
      /** What the chat has used, whole: as each model message starts and ends, and when what KOS did beside a turn is counted. Not a step of any turn. */
      kind: "tokens";
      conversationId: string;
      tokens: ChatTokens;
    }
  | { kind: "turn-end"; conversationId: string };

export type ProgressListener = (event: ProgressEvent) => void;

/** What takes secrets out of a turn's words, and how much of a stream so far it can be shown with no value split. */
export interface ProgressScrubber {
  scrub(text: string): string;
  settled(text: string): number;
}

/** What ends the words being said: the turn goes on to something else. Anything told beside them (a chat named, a note, a picture) leaves the held ones held. */
const ENDS_WORDS: ReadonlySet<ProgressEvent["kind"]> = new Set(["turn-start", "turn-end", "tool-start", "fresh", "heard"]);

/** Held words this long are looked at again only once there is an eighth more of them, so a long run on its way costs no more to read than its length. They wait that much longer at most, and nothing goes sooner. */
const LONG_HOLD = 512;

/**
 * How much of a turn's streamed words are kept so a reader arriving late can
 * catch up. Reasoning arrives as many small deltas; each run of them is kept
 * as one entry, and past this the oldest words go first.
 */
const MAX_REPLAY_TEXT = 40_000;
/** How much of a call's input a replayed step keeps: a file being written is words too. */
const MAX_REPLAY_INPUT = 2_000;

/**
 * An event with every secret value taken out of the words it carries: what
 * was said, a step's summary, input and result. The answer as it streams is
 * scrubbed apart, in ProgressBus.stream, since a value may be split across
 * its pieces.
 */
function scrubbed(event: ProgressEvent, scrub: (text: string) => string): ProgressEvent {
  switch (event.kind) {
    case "turn-start":
    case "heard":
      return event.said === undefined ? event : { ...event, said: scrub(event.said) };
    case "tool-start":
      return { ...event, summary: scrub(event.summary), ...(event.input ? { input: scrubDeep(event.input, scrub) } : {}) };
    case "tool-end":
      return event.result === undefined ? event : { ...event, result: scrub(event.result) };
    case "note":
      return { ...event, text: scrub(event.text) };
    default:
      return event;
  }
}

/** A step's input as a replay keeps it: whole when small, each long string cut, and none past that. */
function replayedInput(input: Record<string, unknown>): Record<string, unknown> | undefined {
  if (JSON.stringify(input).length <= MAX_REPLAY_INPUT) return input;
  const cut = Object.fromEntries(
    Object.entries(input).map(([k, v]) => [k, typeof v === "string" && v.length > MAX_REPLAY_INPUT / 4 ? `${v.slice(0, MAX_REPLAY_INPUT / 4)}…` : v]),
  );
  return JSON.stringify(cut).length <= MAX_REPLAY_INPUT ? cut : undefined;
}

/**
 * A fan-out that remembers the turn currently in flight.
 *
 * It used to remember nothing, which was fine for a reader who stayed and
 * wrong for one who reloaded: every thought and tool call already streamed was
 * gone, and the page showed a spinner over an empty space until the turn
 * happened to finish. What is kept is only the turn in progress, discarded
 * when it ends, because from that point the transcript is the record.
 *
 * Every step is kept: a cap on events, filled by deltas within a few steps,
 * replayed a long turn as its first few steps alone. Only words are capped.
 */
export class ProgressBus {
  private readonly listeners = new Set<ProgressListener>();
  /** Events of the in-flight turn, per conversation. */
  private readonly inFlight = new Map<string, ProgressEvent[]>();
  private readonly textSize = new Map<string, number>();

  /** Streamed words not yet passed on, as they came, per conversation: a secret's start, perhaps, its rest still to come. And how long they are to be before they are looked at again. */
  private readonly held = new Map<string, { of: "reasoning" | "text"; text: string; lookAt: number }>();

  /** `scrubber` takes secret values out of an event's words before anyone sees or keeps them. */
  constructor(private readonly scrubber: ProgressScrubber = { scrub: (text) => text, settled: (text) => text.length }) {}

  subscribe(listener: ProgressListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Everything needed to draw the turns currently running, in the order they
   * happened. Replayed to a reader as it connects.
   */
  snapshot(): ProgressEvent[] {
    return [...this.inFlight.values()].flat();
  }

  /** Conversations with a turn in flight right now. */
  running(): string[] {
    return [...this.inFlight.keys()];
  }

  private remember(event: ProgressEvent): void {
    if (event.kind === "renamed" || event.kind === "archived") return;
    const id = event.conversationId;
    if (event.kind === "turn-start") {
      this.inFlight.set(id, [event]);
      this.textSize.set(id, 0);
      return;
    }
    if (event.kind === "turn-end") {
      // The transcript is the record from here; keeping this would mean
      // replaying a turn that has already landed in the message list.
      this.inFlight.delete(id);
      this.textSize.delete(id);
      return;
    }
    const kept = this.inFlight.get(id);
    if (!kept) return;
    // Whole each time: the last one alone is told again.
    if (event.kind === "tokens") {
      const before = kept.findIndex((e) => e.kind === "tokens");
      if (before >= 0) kept.splice(before, 1);
    }
    if (event.kind === "tool-start" && event.input) {
      const { input, ...step } = event;
      const short = replayedInput(input);
      kept.push(short ? { ...step, input: short } : step);
      return;
    }
    if (event.kind !== "delta") {
      kept.push(event);
      return;
    }
    // A run of words between two steps is one entry, as a reader draws it.
    const last = kept.at(-1);
    // The pieces were scrubbed whole as they streamed, so joined they need nothing more.
    if (last?.kind === "delta" && last.of === event.of) kept[kept.length - 1] = { ...last, text: last.text + event.text };
    else kept.push({ ...event });
    const size = (this.textSize.get(id) ?? 0) + event.text.length;
    this.textSize.set(id, size - this.forget(kept, size - MAX_REPLAY_TEXT));
  }

  /** The oldest words of a turn, up to `over` characters, gone; how many went. */
  private forget(kept: ProgressEvent[], over: number): number {
    let gone = 0;
    for (let i = 0; i < kept.length && gone < over; ) {
      const e = kept[i]!;
      if (e.kind !== "delta") {
        i += 1;
        continue;
      }
      const cut = Math.min(e.text.length, over - gone);
      gone += cut;
      if (cut === e.text.length) kept.splice(i, 1);
      else {
        kept[i] = { ...e, text: e.text.slice(cut) };
        i += 1;
      }
    }
    return gone;
  }

  emit(given: ProgressEvent): void {
    if (given.kind === "delta") return this.stream(given);
    // Words held for this conversation go first, so they stay ahead of what follows them.
    if (ENDS_WORDS.has(given.kind)) this.release(given.conversationId);
    // When a turn began, so a reader joining it later counts from then, not from when it joined.
    const stamped = given.kind === "turn-start" && given.at === undefined ? { ...given, at: Date.now() } : given;
    this.deliver(scrubbed(stamped, (text) => this.scrubber.scrub(text)));
  }

  /**
   * A piece of streamed words, passed on scrubbed at once, all but an end
   * that may be the start of a secret: that is kept until more come, so a
   * secret split across pieces is whole when it is looked for. What is held
   * goes out before the turn's next step, or its end.
   */
  private stream(event: Extract<ProgressEvent, { kind: "delta" }>): void {
    const id = event.conversationId;
    if (this.held.get(id)?.of !== event.of) this.release(id);
    const { text: held, lookAt } = this.held.get(id) ?? { text: "", lookAt: 0 };
    const text = held + event.text;
    if (text.length < lookAt) return void this.held.set(id, { of: event.of, text, lookAt });
    const cut = this.scrubber.settled(text);
    const rest = text.slice(cut);
    if (rest) this.held.set(id, { of: event.of, text: rest, lookAt: rest.length > LONG_HOLD ? rest.length * 1.125 : 0 });
    else this.held.delete(id);
    if (cut > 0) this.deliver({ ...event, text: this.scrubber.scrub(text.slice(0, cut)) });
  }

  /** What is held for a conversation, passed on now. */
  private release(id: string): void {
    const held = this.held.get(id);
    if (!held) return;
    this.held.delete(id);
    this.deliver({ kind: "delta", conversationId: id, of: held.of, text: this.scrubber.scrub(held.text) });
  }

  private deliver(event: ProgressEvent): void {
    this.remember(event);
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // A broken listener is a broken reader, not a broken turn.
      }
    }
  }

  get size(): number {
    return this.listeners.size;
  }
}
