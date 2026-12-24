import { NOT_RUN_PREFIX } from "@kos/shared";

import type { ToolBox } from "../agent/loop.js";
import { toolUse } from "../kernel/caller.js";
import type { HeardWords, OwnerWords } from "../models/heard.js";
import type { ContentBlock, ModelMessage, ToolDef } from "../models/types.js";
import type { LiveScreenEvent, LiveWatch } from "./screens.js";
import { readLiveOut, type LiveIn, type LiveOpen, type LiveSession } from "./types.js";

/**
 * The live loop: one model session held open over a screen that streams.
 *
 * The screen's changes, the owner's words and each act's result go in as
 * they happen; acts come out as the model makes them. Each act is run
 * through the turn's own guarded toolbox, one at a time, exactly as a
 * stepwise turn's call is: nothing here judges, approves or skips a gate.
 * What this adds is only the order of things: no model request per look.
 *
 * It ends when the model says it is done, the owner stops it, the device
 * ends the session, a budget runs out, or the live route fails, stalls or
 * misbehaves. That last case is a fallback: the caller runs the ordinary
 * stepwise turn and says so.
 */

export interface LiveLimits {
  /** How long a session may work, ms, not counting time it waited on the owner. */
  maxMs: number;
  maxActs: number;
  /** Tokens in and out, as the provider reports them. */
  maxTokens: number;
  /** The most acts started in a second: a later one waits. */
  actsPerSecond: number;
  /** How long the provider has to open the session. */
  openTimeoutMs: number;
  /** How long the provider may say nothing while it is free to act, before it is taken as stalled. */
  stallMs: number;
  /** How long the provider has to take one event. */
  sendTimeoutMs: number;
  /** How many things the provider may get wrong (an event that is none, a tool the session does not have) before the session is ended. */
  strikes: number;
  /** How many acts in a row may come from an epoch already gone. */
  staleActs: number;
  /** The most of the screen's words folded into one event while the provider is slow to take them; past it the whole screen is sent again instead. */
  screenChars: number;
}

export const LIVE_LIMITS: LiveLimits = {
  maxMs: 10 * 60_000,
  maxActs: 200,
  maxTokens: 400_000,
  actsPerSecond: 5,
  openTimeoutMs: 15_000,
  stallMs: 20_000,
  sendTimeoutMs: 10_000,
  strikes: 3,
  staleActs: 10,
  screenChars: 12_000,
};

export interface LiveRun {
  /** Open a session on the live route. */
  open(open: LiveOpen): Promise<LiveSession>;
  instructions: string;
  task: string;
  /** The acts the session may make. Any other tool it names is refused unrun. */
  tools: ToolDef[];
  /** The turn's guarded toolbox: every act is one call of it. */
  toolbox: Pick<ToolBox, "execute">;
  watch(on: (event: LiveScreenEvent) => void): Promise<LiveWatch>;
  /** What the owner said to the turn since it was last asked. */
  heard?: () => HeardWords | undefined;
  /** Told when KOS starts and stops waiting on the owner about an act of this chat. */
  onHold?: (listener: (held: boolean) => void) => () => void;
  /** The turn's Stop. */
  signal: AbortSignal;
  limits?: Partial<LiveLimits>;
  /** Words for the owner, as they come. */
  onSay?: (text: string) => void;
  now?: () => number;
}

/** How a session ended. `fallback` is the live route's own failure: the turn goes on stepwise. */
export type LiveOutcome = "done" | "stopped" | "budget" | "ended" | "fallback";

export interface LiveResult {
  outcome: LiveOutcome;
  /** Why, for every outcome but `done`: one line the owner can read. */
  why?: string;
  /** The model's answer when it finished; what it had said otherwise. */
  text: string;
  /** The acts made and what each came to, as a turn's calls are kept. */
  messages: ModelMessage[];
  acts: number;
  ms: number;
  inputTokens: number;
  outputTokens: number;
}

/** How often the owner's words are looked for between acts. */
const STEER_MS = 150;

/** An event before the session's epoch is put on it. */
type Unstamped<E> = E extends { epoch: number } ? Omit<E, "epoch"> : never;

type Timed<T> = { ok: true; value: T } | { ok: false };

function within<T>(work: Promise<T>, ms: number): Promise<Timed<T>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ ok: false }), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve({ ok: true, value });
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export async function runLive(run: LiveRun): Promise<LiveResult> {
  const limits = { ...LIVE_LIMITS, ...run.limits };
  const now = run.now ?? Date.now;
  const started = now();
  const allowed = new Set(run.tools.map((t) => t.name));
  const over = new AbortController();
  const messages: ModelMessage[] = [];
  let epoch = 0;
  let acts = 0;
  let strikes = 0;
  let stale = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let said = "";
  /** How it ends, once something has decided it. */
  let ending: { outcome: LiveOutcome; why?: string; text?: string } | undefined;
  /** Wakes the loop from its wait. */
  let poke: (() => void) | undefined;
  /** Why the stream is stopped, while it is. */
  const paused = new Set<"owner" | "hold">();
  let pausedAt = 0;
  let pausedMs = 0;
  /** When the provider last said something or took something. */
  let lastSign = started;
  let lastActAt = -Infinity;
  /** The last screen event the watch gave. */
  let seenSeq = 0;
  /** A whole screen was asked for: changes are dropped until it comes. */
  let awaitingFull = false;
  let session: LiveSession | undefined;
  let watch: LiveWatch | undefined;
  /** The owner's words not yet kept beside a result. */
  let unkept: HeardWords | undefined;
  const seenIds = new Set<string>();

  const end = (outcome: LiveOutcome, why?: string, text?: string): void => {
    ending ??= { outcome, ...(why !== undefined ? { why } : {}), ...(text !== undefined ? { text } : {}) };
    poke?.();
  };
  const worked = (): number => now() - started - pausedMs - (paused.size ? now() - pausedAt : 0);

  // ---- what goes in: one event at a time, the screen's changes folded together while the provider is busy.
  const queue: LiveIn[] = [];
  let sending = false;
  const pump = async (): Promise<void> => {
    if (sending || !session) return;
    sending = true;
    try {
      while (queue.length && !ending) {
        const event = queue.shift()!;
        const sent = await within(session.send(event), limits.sendTimeoutMs);
        if (!sent.ok) return end("fallback", "the live model stopped taking what it was sent");
        lastSign = now();
        if (event.kind === "screen") watch?.ack(event.seq);
      }
    } catch (err) {
      end("fallback", `the live session failed: ${messageOf(err)}`);
    } finally {
      sending = false;
    }
  };
  const post = (event: Unstamped<LiveIn>): void => {
    queue.push({ ...event, epoch } as LiveIn);
    void pump();
  };
  /** What the model knows was overtaken: acts it made before hearing of it are not run. */
  const overtaken = (): void => {
    epoch += 1;
  };

  const onScreen = (event: LiveScreenEvent): void => {
    if (ending) return;
    if (event.kind === "ended") return end("ended", event.why);
    if (event.kind === "lost") return end("fallback", `the screen's stream was lost: ${event.why}`);
    if (event.kind === "paused") return pause("owner");
    if (event.kind === "resumed") return unpause("owner");
    seenSeq = event.seq;
    // Stopped, or waiting for the whole screen: this change is not sent, and the device is not kept waiting on it.
    if (paused.size || (awaitingFull && !event.full)) return void watch?.ack(event.seq);
    if (event.full) {
      awaitingFull = false;
      // A whole screen replaces every change still waiting to be sent.
      for (let i = queue.length - 1; i >= 0; i -= 1) if (queue[i]!.kind === "screen") queue.splice(i, 1);
      return post({ kind: "screen", seq: event.seq, full: true, text: event.text, ...(event.image ? { image: event.image } : {}) });
    }
    // Folded into a change still waiting to be sent; never into a whole screen, which is sent as it is.
    const tail = queue.at(-1);
    if (tail?.kind === "screen" && !tail.full && tail.epoch === epoch) {
      if (tail.text.length + event.text.length > limits.screenChars) {
        queue.pop();
        awaitingFull = true;
        watch?.resync();
        return;
      }
      tail.text = `${tail.text}\n${event.text}`;
      tail.seq = event.seq;
      if (event.image) tail.image = event.image;
      return;
    }
    post({ kind: "screen", seq: event.seq, full: false, text: event.text, ...(event.image ? { image: event.image } : {}) });
  };

  function pause(why: "owner" | "hold"): void {
    if (paused.has(why)) return;
    if (!paused.size) {
      pausedAt = now();
      overtaken();
      post({ kind: "paused", why });
    }
    paused.add(why);
  }
  function unpause(why: "owner" | "hold"): void {
    if (!paused.delete(why) || paused.size) return;
    pausedMs += now() - pausedAt;
    lastSign = now();
    overtaken();
    post({ kind: "resumed" });
    poke?.();
  }

  const hear = (heard: HeardWords | undefined): void => {
    if (!heard?.words.length) return;
    unkept = { mark: heard.mark, words: [...(unkept?.words ?? []), ...heard.words] };
    overtaken();
    for (const w of heard.words) post({ kind: "owner", text: w.where ? `${w.text}\n\n[where the owner said that]\n${w.where}` : w.text });
  };

  const strike = (what: string): void => {
    strikes += 1;
    if (strikes >= limits.strikes) end("fallback", `the live model misbehaved: ${what}`);
  };

  const result = (): LiveResult => {
    const { outcome, why, text } = ending ?? { outcome: "fallback" as const, why: "the live session ended unexpectedly", text: undefined };
    keepHeard(messages, unkept);
    return { outcome, ...(why !== undefined ? { why } : {}), text: text ?? said.trim(), messages, acts, ms: now() - started, inputTokens, outputTokens };
  };

  const onAbort = (): void => end("stopped", "the owner pressed Stop");
  run.signal.addEventListener("abort", onAbort, { once: true });
  let offHold: (() => void) | undefined;
  try {
    if (run.signal.aborted) {
      onAbort();
      return result();
    }
    try {
      const opened = await within(run.open({ instructions: run.instructions, task: run.task, tools: run.tools, signal: over.signal }), limits.openTimeoutMs);
      if (!opened.ok) {
        end("fallback", "the live model did not open a session in time");
        return result();
      }
      session = opened.value;
    } catch (err) {
      end("fallback", `the live model could not open a session: ${messageOf(err)}`);
      return result();
    }
    if (ending) return result();
    try {
      watch = await run.watch(onScreen);
    } catch (err) {
      end("fallback", `the screen could not be watched: ${messageOf(err)}`);
      return result();
    }
    offHold = run.onHold?.((held) => {
      if (held) {
        watch?.pause();
        pause("hold");
      } else {
        unpause("hold");
        watch?.resume();
      }
    });
    lastSign = now();
    void pump();

    const events = session.events[Symbol.asyncIterator]();
    type Pulled = { event: IteratorResult<unknown> } | { failed: unknown };
    let pull: Promise<Pulled> | undefined;
    while (!ending) {
      hear(run.heard?.());
      const left = limits.maxMs - worked();
      if (left <= 0) {
        end("budget", `the live session reached its time limit (${Math.round(limits.maxMs / 60_000)} min)`);
        break;
      }
      const quiet = now() - lastSign;
      if (!paused.size && quiet >= limits.stallMs) {
        end("fallback", `the live model said nothing for ${Math.round(limits.stallMs / 1000)} s`);
        break;
      }
      pull ??= events.next().then(
        (event) => ({ event }),
        (failed: unknown) => ({ failed }),
      );
      const waitMs = Math.max(1, Math.min(STEER_MS, left, paused.size ? STEER_MS : limits.stallMs - quiet));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const got = await Promise.race([
        pull,
        new Promise<undefined>((resolve) => {
          poke = () => resolve(undefined);
          timer = setTimeout(() => resolve(undefined), waitMs);
        }),
      ]);
      clearTimeout(timer);
      poke = undefined;
      if (!got) continue;
      pull = undefined;
      if ("failed" in got) {
        end("fallback", `the live session failed: ${messageOf(got.failed)}`);
        break;
      }
      if (got.event.done) {
        end("fallback", "the live model closed the session before it was done");
        break;
      }
      lastSign = now();
      const event = readLiveOut(got.event.value);
      if (!event) {
        strike("it sent something that is no event");
        continue;
      }
      if (event.kind === "alive") continue;
      if (event.kind === "say") {
        said += event.text;
        run.onSay?.(event.text);
        continue;
      }
      if (event.kind === "usage") {
        inputTokens += event.inputTokens;
        outputTokens += event.outputTokens;
        if (inputTokens + outputTokens > limits.maxTokens) end("budget", `the live session reached its token limit (${limits.maxTokens})`);
        continue;
      }
      if (event.kind === "look") {
        overtaken();
        awaitingFull = true;
        watch.resync();
        continue;
      }
      if (event.kind === "done") {
        end("done", undefined, event.text);
        break;
      }
      // An act. Made before the model heard of what overtook it, or while the stream is stopped: not run, and it is told so.
      if (event.epoch !== epoch || paused.size) {
        stale += 1;
        if (stale >= limits.staleActs) end("fallback", "the live model kept acting on a screen it had been told was gone");
        post({ kind: "result", id: event.id, content: `${NOT_RUN_PREFIX}something changed since you decided this (an act failed, the owner spoke or took over, or the screen was sent again). Read what was sent since and decide again.`, isError: false, after: seenSeq });
        continue;
      }
      stale = 0;
      if (!allowed.has(event.name)) {
        strike(`it called ${event.name.slice(0, 80)}, which this session does not have`);
        post({ kind: "result", id: event.id, content: `${NOT_RUN_PREFIX}this session has no such tool.`, isError: true, after: seenSeq });
        continue;
      }
      if (seenIds.has(event.id)) {
        strike("it used one act id twice");
        continue;
      }
      seenIds.add(event.id);
      if (acts >= limits.maxActs) {
        end("budget", `the live session reached its limit of ${limits.maxActs} acts`);
        break;
      }
      const gap = lastActAt + 1000 / limits.actsPerSecond - now();
      if (gap > 0) await new Promise<void>((resolve) => setTimeout(resolve, gap));
      if (ending) break;
      acts += 1;
      lastActAt = now();
      const done = await toolUse.run(event.id, () => run.toolbox.execute(event.name, event.input));
      // The owner's words that rode in with the result are the session's to hear too.
      const heardWith = done.heard;
      const block: ContentBlock = {
        type: "tool_result",
        toolUseId: event.id,
        content: done.content,
        isError: done.isError,
        ...(done.images?.length ? { images: done.images } : {}),
      };
      messages.push({ role: "assistant", content: [{ type: "tool_use", id: event.id, name: event.name, input: event.input }], at: lastActAt }, { role: "user", content: [block], at: now() });
      if (done.isError) overtaken();
      post({ kind: "result", id: event.id, content: done.content, isError: done.isError, ...(done.images?.length ? { images: done.images } : {}), after: seenSeq });
      hear(heardWith);
      lastSign = now();
    }
    return result();
  } finally {
    run.signal.removeEventListener("abort", onAbort);
    offHold?.();
    over.abort();
    session?.close();
    watch?.stop();
  }
}

/** The owner's words heard in a session, kept in its transcript beside the last result, as a stepwise turn keeps them; with no act made, as a message of their own. */
function keepHeard(messages: ModelMessage[], heard: HeardWords | undefined): void {
  if (!heard) return;
  const last = messages.at(-1)?.content[0];
  if (last?.type === "tool_result") {
    const words: OwnerWords[] = [...(last.heard?.words ?? []), ...heard.words];
    last.heard = { mark: heard.mark, words };
    return;
  }
  messages.push({ role: "user", content: [{ type: "text", text: heard.words.map((w) => w.text).join("\n\n") }], at: Date.now() });
}
