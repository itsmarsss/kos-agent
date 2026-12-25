import { NOT_RUN_PREFIX } from "@kos/shared";

import type { ToolBox } from "../agent/loop.js";
import { toolUse } from "../kernel/caller.js";
import { OVERHEARD_BLOCK, type HeardWords, type OwnerWords } from "../models/heard.js";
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
  /** The most of the screen's words in one event, changes folded together and whole screens alike; past it the whole screen is asked for again, cut to fit. */
  screenChars: number;
  /** The most of the screen's words sent in any one minute: past it nothing is sent until the minute has room, and then the whole screen. */
  screenCharsPerMinute: number;
  /** The most of the screen's words sent in a session, whatever the provider counts: past it the session ends. */
  screenCharsPerSession: number;
  /** How long the stream may stay stopped for the owner (a takeover, an ask) before the session lets go of the model. */
  maxPausedMs: number;
  /** How long a whole screen that was asked for may take to come. */
  screenTimeoutMs: number;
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
  screenCharsPerMinute: 150_000,
  screenCharsPerSession: 1_000_000,
  maxPausedMs: 10 * 60_000,
  screenTimeoutMs: 10_000,
};

/** The fewest acts a second a limit may be set to: lower, and the wait before an act is a window things change in. */
export const MIN_ACTS_PER_SECOND = 1;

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
  /** How many characters of the screen's words KOS sent the model, by its own count. */
  screenChars: number;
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

/** An error's words for a line the owner and a model read: one line, printable, short. A device or a provider wrote them. */
export const errorLine = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/[^\x20-\x7e]+/g, " ").trim().slice(0, 160);
const messageOf = errorLine;

export async function runLive(run: LiveRun): Promise<LiveResult> {
  const merged = { ...LIVE_LIMITS, ...run.limits };
  const limits = { ...merged, actsPerSecond: Math.max(MIN_ACTS_PER_SECOND, merged.actsPerSecond) };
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
  /** A whole screen is due (the first, one asked for, one after a pause): changes are dropped and no act is run until it comes. */
  let awaitingFull = true;
  let awaitingSince = started;
  /** The last screen event the model was sent. */
  let sentSeq = 0;
  let screenChars = 0;
  /** What was sent of the screen in the last minute: when, and how much. */
  const lately: { at: number; chars: number }[] = [];
  /** The minute's allowance ran out: nothing of the screen is sent until it has room. */
  let throttled = false;
  let pauseTimer: ReturnType<typeof setTimeout> | undefined;
  let session: LiveSession | undefined;
  let watch: LiveWatch | undefined;
  /** The owner's words not yet kept beside a result. */
  let unkept: HeardWords | undefined;
  const seenIds = new Set<string>();

  /** Let go of the model's session and the device's stream. Done the moment the session's end is decided, though an act in flight has yet to return. */
  const letGo = (): void => {
    clearTimeout(pauseTimer);
    over.abort();
    session?.close();
    watch?.deciding(undefined);
    watch?.stop();
  };
  const end = (outcome: LiveOutcome, why?: string, text?: string): void => {
    ending ??= { outcome, ...(why !== undefined ? { why } : {}), ...(text !== undefined ? { text } : {}) };
    letGo();
    poke?.();
  };
  /** A whole screen is wanted: nothing is run until it has come and been sent. */
  const wantWhole = (ask: boolean): void => {
    if (!awaitingFull) awaitingSince = now();
    awaitingFull = true;
    if (ask) watch?.resync();
  };
  const sentLately = (): number => {
    while (lately.length && now() - lately[0]!.at >= 60_000) lately.shift();
    return lately.reduce((sum, l) => sum + l.chars, 0);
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
        // Taking what it is sent is not a sign of life: a model that says nothing on a busy screen is still stalled.
        if (event.kind === "screen") {
          sentSeq = event.seq;
          screenChars += event.text.length;
          lately.push({ at: now(), chars: event.text.length });
          watch?.ack(event.seq);
          if (screenChars > limits.screenCharsPerSession) return end("budget", `the live session reached its limit on what the screen may send (${limits.screenCharsPerSession} characters)`);
        }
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
    // Stopped, over the minute's allowance, or waiting for the whole screen: this change is not sent, and the device is not kept waiting on it.
    if (paused.size || throttled || (awaitingFull && !event.full)) return void watch?.ack(event.seq);
    // The source words within the cap it was given; one that did not is not sent.
    if (event.text.length > limits.screenChars) return end("fallback", "the screen's stream sent more words in one event than it was allowed");
    if (sentLately() + queued() + event.text.length > limits.screenCharsPerMinute) {
      throttled = true;
      // What changes from here is not shown to the model, so nothing it decides is run until it has been sent the whole screen again.
      wantWhole(false);
      for (let i = queue.length - 1; i >= 0; i -= 1) if (queue[i]!.kind === "screen") queue.splice(i, 1);
      return void watch?.ack(event.seq);
    }
    if (event.full) {
      // A whole screen replaces every change still waiting to be sent.
      for (let i = queue.length - 1; i >= 0; i -= 1) if (queue[i]!.kind === "screen") queue.splice(i, 1);
      // One that was due (asked for, or after a pause) overtakes what the model decided before it: it is the first event of a new epoch.
      if (awaitingFull) overtaken();
      awaitingFull = false;
      return post({ kind: "screen", seq: event.seq, full: true, text: event.text, ...(event.image ? { image: event.image } : {}) });
    }
    // Folded into a change still waiting to be sent; never into a whole screen, which is sent as it is.
    const tail = queue.at(-1);
    if (tail?.kind === "screen" && !tail.full && tail.epoch === epoch) {
      if (tail.text.length + event.text.length + 1 > limits.screenChars) {
        queue.pop();
        return wantWhole(true);
      }
      tail.text = `${tail.text}\n${event.text}`;
      tail.seq = event.seq;
      if (event.image) tail.image = event.image;
      return;
    }
    post({ kind: "screen", seq: event.seq, full: false, text: event.text, ...(event.image ? { image: event.image } : {}) });
  };
  /** The screen's words waiting to be sent. */
  const queued = (): number => queue.reduce((sum, e) => sum + (e.kind === "screen" ? e.text.length : 0), 0);

  function pause(why: "owner" | "hold"): void {
    if (paused.has(why)) return;
    if (!paused.size) {
      pausedAt = now();
      overtaken();
      post({ kind: "paused", why });
      // Stopped for the owner too long, the model is let go: its connection is not held open on a wait nobody is timing.
      pauseTimer = setTimeout(() => end("budget", `the live session waited on the owner for ${Math.round(limits.maxPausedMs / 60_000)} min`), limits.maxPausedMs);
    }
    paused.add(why);
  }
  function unpause(why: "owner" | "hold"): void {
    if (!paused.delete(why) || paused.size) return;
    clearTimeout(pauseTimer);
    pausedMs += now() - pausedAt;
    lastSign = now();
    overtaken();
    post({ kind: "resumed" });
    // The owner, or whatever was under their card, may have changed anything: nothing is run until the whole screen has come.
    wantWhole(false);
    poke?.();
  }

  const hear = (heard: HeardWords | undefined): void => {
    if (!heard?.words.length) return;
    unkept = { mark: heard.mark, words: [...(unkept?.words ?? []), ...heard.words] };
    overtaken();
    // Their words alone; where they said them is a page's or an app's to name, and rides apart.
    for (const w of heard.words) post({ kind: "owner", mark: heard.mark, text: w.text, ...(w.where ? { where: w.where } : {}), ...(w.overheard ? { overheard: true as const } : {}) });
  };

  const strike = (what: string): void => {
    strikes += 1;
    if (strikes >= limits.strikes) end("fallback", `the live model misbehaved: ${what}`);
  };

  const result = (): LiveResult => {
    const { outcome, why, text } = ending ?? { outcome: "fallback" as const, why: "the live session ended unexpectedly", text: undefined };
    keepHeard(messages, unkept);
    return { outcome, ...(why !== undefined ? { why } : {}), text: text ?? said.trim(), messages, acts, ms: now() - started, inputTokens, outputTokens, screenChars };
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
      if (!paused.size && awaitingFull && !throttled && now() - awaitingSince >= limits.screenTimeoutMs) {
        end("fallback", "the screen's stream did not send the whole screen when it was asked for");
        break;
      }
      // The minute has room again: the whole screen, since what changed meanwhile was not sent.
      if (throttled && sentLately() < limits.screenCharsPerMinute / 2) {
        throttled = false;
        awaitingSince = now();
        wantWhole(true);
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
        wantWhole(true);
        continue;
      }
      if (event.kind === "done") {
        end("done", undefined, event.text);
        break;
      }
      // An act. One the session was not given, or said twice, is the model's mistake, whenever it comes.
      if (!allowed.has(event.name)) {
        strike(`it called ${event.name.replace(/[^\x20-\x7e]+/g, " ").slice(0, 80)}, which this session does not have`);
        post({ kind: "result", id: event.id, content: `${NOT_RUN_PREFIX}this session has no such tool.`, isError: true, after: seenSeq });
        continue;
      }
      if (seenIds.has(event.id)) {
        strike("it used one act id twice");
        continue;
      }
      if (event.seq > sentSeq) {
        strike("it said it had seen a screen it was not sent");
        post({ kind: "result", id: event.id, content: `${NOT_RUN_PREFIX}you named a screen you were not sent.`, isError: true, after: seenSeq });
        continue;
      }
      if (acts >= limits.maxActs) {
        end("budget", `the live session reached its limit of ${limits.maxActs} acts`);
        break;
      }
      // No faster than the rate, and judged only once the wait is over: what changes in the wait counts.
      const gap = lastActAt + 1000 / limits.actsPerSecond - now();
      if (gap > 0) await new Promise<void>((resolve) => setTimeout(resolve, gap));
      if (ending) break;
      hear(run.heard?.());
      // Made before the model read what overtook it, while the stream is stopped, or before the whole screen it is owed: not run, and it is told so.
      if (event.epoch !== epoch || paused.size || awaitingFull) {
        stale += 1;
        if (stale >= limits.staleActs) end("fallback", "the live model kept acting on a screen it had been told was gone");
        post({ kind: "result", id: event.id, content: `${NOT_RUN_PREFIX}something changed since you decided this (an act failed, the owner spoke or took over, or the screen was sent again). Read what was sent since and decide again.`, isError: false, after: seenSeq });
        continue;
      }
      stale = 0;
      seenIds.add(event.id);
      acts += 1;
      lastActAt = now();
      // The screen the model decided on goes with the act: a control that reads differently since is refused where it is acted on.
      watch.deciding(event.seq);
      const done = await toolUse.run(event.id, () => run.toolbox.execute(event.name, event.input)).finally(() => watch?.deciding(undefined));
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
    letGo();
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
  const overheard = heard.words.some((w) => w.overheard);
  messages.push({
    role: "user",
    content: [{ type: "text", text: heard.words.map((w) => w.text).join("\n\n") }, ...(overheard ? [{ type: "text" as const, text: OVERHEARD_BLOCK, overheard: true as const }] : [])],
    at: Date.now(),
  });
}
