import { useEffect, useState, useSyncExternalStore } from "react";
import type { CallOutcome, ChatTokens, TokenUse } from "@kos/shared";

import type { MessageOrigin } from "./api.js";
import { socket } from "./socket.js";

/**
 * What each conversation is doing, streamed from the host.
 *
 * One connection and one map for the whole app, not one per component. Held
 * per mount, the state was thrown away every time the chat view unmounted, so
 * leaving a running conversation and coming back showed nothing at all until
 * the next event happened to arrive.
 *
 * The steps accumulate rather than replace: a turn is a sequence of thoughts
 * and tool calls, and the reader should watch it build up.
 */

export type ProgressEvent =
  | { kind: "turn-start"; conversationId: string; said?: string; from?: string; origin?: MessageOrigin; files?: { name: string; path: string }[]; mid?: string; pendingId?: number; at?: number }
  | {
      kind: "tool-start";
      conversationId: string;
      tool: string;
      summary: string;
      input?: Record<string, unknown>;
      yours?: true;
      at?: number;
      toolUseId?: string;
    }
  | { kind: "tool-held"; conversationId: string; tool: string; held: boolean; toolUseId?: string }
  | {
      kind: "tool-end";
      conversationId: string;
      tool: string;
      isError: boolean;
      result?: string;
      ms?: number;
      waitedMs?: number;
      outcome?: CallOutcome;
      pendingId?: string;
      toolUseId?: string;
    }
  | { kind: "delta"; conversationId: string; of: "reasoning" | "text"; text: string }
  | { kind: "note"; conversationId: string; text: string }
  | { kind: "congregation"; conversationId: string; members: CongregationMember[] }
  | { kind: "frame"; conversationId: string; tool: string; frameId: number; toolUseId?: string; site?: string }
  | { kind: "heard"; conversationId: string; said: string; pendingId?: number; mid?: string; from?: string }
  | { kind: "renamed"; conversationId: string; title: string }
  | { kind: "archived"; conversationId: string }
  | { kind: "tokens"; conversationId: string; tokens: ChatTokens }
  | { kind: "turn-end"; conversationId: string };

/** One conversation a turn is waiting on, when it asked several at once. */
export interface CongregationMember {
  id: string;
  title: string;
  status: "working" | "done" | "failed";
}

/** One thing that happened during a turn, in the order it happened. */
export type LiveStep =
  | { kind: "reasoning"; text: string }
  | {
      kind: "tool";
      tool: string;
      summary: string;
      done: boolean;
      isError: boolean;
      /** Carried so a running call can be opened like a finished one. */
      input?: Record<string, unknown>;
      result?: string;
      /** What the step saw, at /api/frames/:id, once it is kept. */
      frameId?: number;
      /** A browser step in the owner's own Chrome, not KOS's. */
      yours?: true;
      /** When it began, epoch ms: the host's stamp, or when this page heard of it. */
      startedAt?: number;
      /** How long it ran, and waited on the owner, once it has ended and the host timed it. */
      ms?: number;
      waitedMs?: number;
      /** How it ended when it never ran, and the ask it left in the Inbox, as KOS knows them. */
      outcome?: CallOutcome;
      pendingId?: string;
      /** The call's own id, where the engine gave one. */
      id?: string;
      /** It waits on the owner's yes. */
      held?: true;
    }
  /**
   * What the owner said while the turn ran, where the turn took it in: after
   * the step whose result carried it, as the stored transcript keeps it.
   */
  | { kind: "said"; text: string; from?: string; pendingId?: number; mid?: string };

export interface Live {
  /** Everything so far this turn, oldest first. */
  steps: LiveStep[];
  /** The reply, as it arrives. */
  text: string;
  /** When the turn started, so a wait can show its length. */
  since: number;
  /**
   * What the owner said to start it, when it was said somewhere other than
   * this page (Discord, iMessage, SMS, another tab), so the words show at
   * once rather than when the turn ends; and where they were said.
   */
  said?: string;
  from?: string;
  /** Where they came from, in the words the transcript will use. */
  origin?: MessageOrigin;
  /** The files that came with them, kept already. */
  files?: { name: string; path: string }[];
  /** The waiting row the turn's words were, when they waited behind another turn. */
  pendingId?: number;
  /** The id the turn's words were sent with. */
  mid?: string;
  /**
   * The turn is over, but what it did is still the only copy on screen.
   *
   * Dropping the steps on turn-end left a gap: the thoughts and tool calls
   * disappeared, and the transcript that contains them arrived a fetch later,
   * so the end of every turn flashed. The steps stay until the reader has the
   * transcript, and the view stops calling it working in the meantime.
   */
  ended?: boolean;
  /**
   * Joined a turn already in progress, after a reload or a reconnect.
   *
   * Whatever was said before this page existed cannot be recovered, so the
   * text here is a fragment. It is withheld rather than shown starting from
   * the middle of a sentence; the whole reply arrives with the transcript
   * when the turn ends.
   */
  resumed?: boolean;
  /**
   * Who this turn is waiting on, when it asked several conversations at
   * once. Replaced whole on each event, so it always says who is still
   * working; it stays up while the combined reply streams in under it.
   */
  congregation?: { members: CongregationMember[] };
  /** What it has used so far, once its first model message says. */
  tokens?: TokenUse;
}

export type ProgressMap = Record<string, Live | undefined>;

/** Where the unfinished call an event is about stands: by its id, else the latest of its tool; -1 when none is. */
function runningCall(steps: readonly LiveStep[], { tool, toolUseId }: { tool: string; toolUseId?: string }): number {
  const at = (is: (s: Extract<LiveStep, { kind: "tool" }>) => boolean): number => steps.reduce((found, s, i) => (s.kind === "tool" && !s.done && is(s) ? i : found), -1);
  const own = toolUseId === undefined ? -1 : at((s) => s.id === toolUseId);
  return own >= 0 ? own : at((s) => s.tool === tool && (toolUseId === undefined || s.id === undefined));
}

function reduce(live: Live, event: ProgressEvent): Live {
  const steps = [...live.steps];
  switch (event.kind) {
    case "tool-start": {
      // What was said before the step narrates it: kept with the steps, and the reply starts over after it.
      // A turn joined midway holds only a fragment of it, which is not shown.
      const said = live.resumed ? "" : live.text.trim();
      if (said) steps.push({ kind: "reasoning", text: said });
      steps.push({
        kind: "tool",
        tool: event.tool,
        summary: event.summary,
        done: false,
        isError: false,
        ...(event.input ? { input: event.input } : {}),
        ...(event.yours ? { yours: true as const } : {}),
        startedAt: event.at ?? Date.now(),
        ...(event.toolUseId !== undefined ? { id: event.toolUseId } : {}),
      });
      return { ...live, steps, text: "" };
    }

    case "tool-held":
    case "tool-end": {
      const i = runningCall(steps, event);
      const step = steps[i];
      if (step?.kind !== "tool") return live;
      const { held: _held, ...rest } = step;
      steps[i] =
        event.kind === "tool-held"
          ? { ...rest, ...(event.held ? { held: true as const } : {}) }
          : {
              ...rest,
              done: true,
              isError: event.isError,
              ...(event.result !== undefined ? { result: event.result } : {}),
              ...(event.ms !== undefined ? { ms: event.ms } : {}),
              ...(event.waitedMs !== undefined ? { waitedMs: event.waitedMs } : {}),
              ...(event.outcome !== undefined ? { outcome: event.outcome } : {}),
              ...(event.pendingId !== undefined ? { pendingId: event.pendingId } : {}),
            };
      return { ...live, steps };
    }

    case "delta": {
      if (event.of === "text") return { ...live, text: live.text + event.text };
      // Reasoning accumulates into the trailing thought, so a summary that
      // arrives in fifty pieces reads as one paragraph rather than fifty.
      const last = steps.at(-1);
      if (last?.kind === "reasoning") {
        steps[steps.length - 1] = { kind: "reasoning", text: last.text + event.text };
      } else {
        steps.push({ kind: "reasoning", text: event.text });
      }
      return { ...live, steps };
    }

    case "heard":
      steps.push({ kind: "said", text: event.said, ...(event.from ? { from: event.from } : {}), ...(event.pendingId !== undefined ? { pendingId: event.pendingId } : {}), ...(event.mid !== undefined ? { mid: event.mid } : {}) });
      return { ...live, steps };

    case "congregation":
      return { ...live, congregation: { members: event.members } };

    case "frame": {
      // The picture lands as its step ends, or just after: it is the most recent step of that tool's.
      for (let i = steps.length - 1; i >= 0; i--) {
        const step = steps[i];
        if (step?.kind === "tool" && step.tool === event.tool) {
          steps[i] = { ...step, frameId: event.frameId };
          break;
        }
      }
      return { ...live, steps };
    }

    default:
      return live;
  }
}

/**
 * Browser steps that work no page: listing the tabs reads what is open and
 * never starts KOS's browser, so it is no reason to open the window, which
 * would start it.
 */
const WORKS_NO_PAGE: ReadonlySet<string> = new Set(["browser.tabs"]);

/**
 * Who is browsing in KOS's own browser right now, and what they are doing, if
 * anyone is: a turn whose latest browser step worked a page there. A step in
 * the owner's Chrome is not: the browser window shows KOS's browser, which
 * that step never touched, and opening the window starts KOS's Chrome.
 */
export function browsingNow(map: ProgressMap): { id: string; doing?: string } | null {
  for (const [id, turn] of Object.entries(map)) {
    if (!turn || turn.ended) continue;
    for (let i = turn.steps.length - 1; i >= 0; i--) {
      const step = turn.steps[i]!;
      if (step.kind !== "tool" || !step.tool.startsWith("browser.")) continue;
      if (step.yours) break;
      if (WORKS_NO_PAGE.has(step.tool)) continue;
      return step.done ? { id } : { id, doing: step.summary };
    }
  }
  return null;
}

/**
 * The shared store. One watch of the dashboard's socket, opened with the
 * first reader and closed with the last, and a map that outlives any
 * particular view.
 */
class ProgressStore {
  private map: ProgressMap = {};
  /** What each chat has used, as last told; and how often the line has come back, since when what was told may be old. */
  private used: ChatsUsed = { by: {}, since: 0 };
  private readonly listeners = new Set<(m: ProgressMap) => void>();
  private stop: (() => void) | null = null;

  subscribe(listener: (m: ProgressMap) => void): () => void {
    this.listeners.add(listener);
    this.open();
    listener(this.map);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.close();
    };
  }

  /**
   * Say a conversation is working before any event has arrived.
   *
   * Used when the conversation list reports a turn in flight that started
   * before this page was open: without it, returning to a running chat looks
   * idle until the next delta.
   */
  seed(conversationId: string): void {
    if (this.map[conversationId]) return;
    this.map = {
      ...this.map,
      [conversationId]: { steps: [], text: "", since: Date.now(), resumed: true },
    };
    this.emit();
  }

  /**
   * Drop a finished turn now that its transcript is on screen.
   *
   * Checked here rather than by the caller: whoever fetched a transcript did
   * so a moment ago, and a turn that has started again since must not have
   * its steps thrown away because of a decision made against the old state.
   */
  settled(conversationId: string): void {
    if (this.map[conversationId]?.ended) this.clear(conversationId);
  }

  /** Drop a conversation the server no longer reports as working. */
  clear(conversationId: string): void {
    if (!this.map[conversationId]) return;
    const next = { ...this.map };
    delete next[conversationId];
    this.map = next;
    this.emit();
  }

  tokens = (): ChatsUsed => this.used;

  private emit(): void {
    for (const listener of this.listeners) listener(this.map);
  }

  private open(): void {
    if (this.stop) return;
    const unwatch = socket.watch("events", {}, (message) => {
      if (!("event" in message)) return;
      const event = message.event as ProgressEvent;
      const id = event.conversationId;
      if (event.kind === "note") {
        // Not part of the live turn: it arrives after one, from work that
        // outlived it. Handed to whoever is listening for notes.
        for (const listener of noteListeners) listener(id, event.text);
        return;
      }
      if (event.kind === "renamed") {
        // Nor is a new title: whoever keeps the list fetches it again.
        for (const listener of renameListeners) listener(id, event.title);
        return;
      }
      if (event.kind === "archived") {
        for (const listener of endListeners) listener(id);
        return;
      }
      if (event.kind === "tokens") {
        this.used = { ...this.used, by: { ...this.used.by, [id]: { tokens: event.tokens, at: this.used.since } } };
        // The chat's, whether or not a turn is drawn for it: it starts none.
        const live = this.map[id];
        if (live && !live.ended && event.tokens.turn) this.map = { ...this.map, [id]: { ...live, tokens: event.tokens.turn } };
        return this.emit();
      }
      if (event.kind === "turn-end") {
        // Marked rather than dropped: whoever is showing it swaps it for the
        // transcript, and clears it then.
        const live = this.map[id];
        if (live) this.map = { ...this.map, [id]: { ...live, ended: true } };
        // Told to whoever keeps a list: a reply landing in another thread is
        // what turns its dot green, and the next poll was up to five seconds off.
        for (const listener of endListeners) listener(id);
      } else if (event.kind === "turn-start") {
        this.map = {
          ...this.map,
          [id]: {
            steps: [],
            text: "",
            // When the host says it began: a reconnect replays the turn, and its clock keeps counting from there.
            since: Math.min(Date.now(), event.at ?? Date.now()),
            ...(event.pendingId !== undefined ? { pendingId: event.pendingId } : {}),
            ...(event.mid !== undefined ? { mid: event.mid } : {}),
            ...(event.said
              ? { said: event.said, ...(event.from ? { from: event.from } : {}), ...(event.origin ? { origin: event.origin } : {}), ...(event.files?.length ? { files: event.files } : {}) }
              : {}),
          },
        };
      } else {
        const live = this.map[id] ?? { steps: [], text: "", since: Date.now() };
        this.map = { ...this.map, [id]: reduce(live, event) };
      }
      this.emit();
    });
    // A dropped connection is not evidence that work stopped: what ran stays
    // as it was. Back, the socket tells each turn that still runs afresh, and
    // one that ended meanwhile is in its transcript.
    let dropped = false;
    const unstate = socket.onState((up) => {
      if (!up) return void (dropped = true);
      if (!dropped) return;
      dropped = false;
      this.used = { ...this.used, since: this.used.since + 1 };
      this.map = {};
      this.emit();
    });
    this.stop = () => {
      unwatch();
      unstate();
    };
  }

  private close(): void {
    this.stop?.();
    this.stop = null;
  }
}

export interface ChatsUsed {
  by: Readonly<Record<string, { tokens: ChatTokens; at: number } | undefined>>;
  since: number;
}

const store = new ProgressStore();

/** Tell the store about work the server says is in flight. */
/** Told when something finishes on its own, after the turn that started it. */
const noteListeners = new Set<(conversationId: string, text: string) => void>();
const endListeners = new Set<(conversationId: string) => void>();
const renameListeners = new Set<(conversationId: string, title: string) => void>();

/** Called when any turn ends, with the conversation it was in, and when KOS archives a chat: the list is read again. */
export function onTurnEnd(listener: (conversationId: string) => void): () => void {
  endListeners.add(listener);
  return () => endListeners.delete(listener);
}

/** Called when a chat gets a new title: named by KOS as its first turn starts, or renamed anywhere. */
export function onRenamed(listener: (conversationId: string, title: string) => void): () => void {
  renameListeners.add(listener);
  return () => renameListeners.delete(listener);
}

export function onNote(
  listener: (conversationId: string, text: string) => void,
): () => void {
  noteListeners.add(listener);
  return () => noteListeners.delete(listener);
}

export function seedProgress(working: string[]): void {
  for (const id of working) store.seed(id);
}

export function clearProgress(conversationId: string): void {
  store.clear(conversationId);
}

/** Hand a finished turn over to the transcript that now holds it. */
export function settleProgress(conversationId: string): void {
  store.settled(conversationId);
}

export function useProgress(): ProgressMap {
  const [map, setMap] = useState<ProgressMap>({});
  useEffect(() => store.subscribe(setMap), []);
  return map;
}

/** What a chat has used as the stream last told it, `at` which coming back of the line, and how often it has come back `since`: told before the last, a read made after it is newer. */
export function useChatUsed(conversationId: string | undefined): { told: { tokens: ChatTokens; at: number } | undefined; since: number } {
  const { by, since } = useSyncExternalStore((changed) => store.subscribe(changed), store.tokens);
  return { told: conversationId === undefined ? undefined : by[conversationId], since };
}
