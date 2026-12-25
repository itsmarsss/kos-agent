import type { ToolImage } from "../models/types.js";

/**
 * A screen a live session watches, as the kernel sees it: something a
 * module offers (computer use does), that streams what changed on the
 * screen of a chat's device session while one is live. The kernel knows no
 * device; it is handed this at boot, as it is handed the owner's Chrome.
 */

export type LiveScreenEvent =
  | {
      /** The screen changed: in words, already marked as the screen's own, with a picture where one was sent. `full` is the whole screen. */
      kind: "change";
      seq: number;
      full: boolean;
      text: string;
      image?: ToolImage;
    }
  /** The owner took over on the device: nothing is streamed until they hand back. */
  | { kind: "paused" }
  | { kind: "resumed" }
  /** The session is over on the device: nothing more comes, and nothing more can be done there. */
  | { kind: "ended"; why: string }
  /** The stream failed while the session goes on: the screen can still be looked at step by step. */
  | { kind: "lost"; why: string };

export interface LiveWatch {
  /** The stream event `seq` and all before it were taken: the device may send as many more. */
  ack(seq: number): void;
  /** Ask for the whole screen again. */
  resync(): void;
  /** Stop the device streaming while KOS waits on the owner; `resume` starts it again with the whole screen. */
  pause(): void;
  resume(): void;
  /**
   * A live session's act is about to run, decided on stream event `seq`:
   * a control it names that reads differently since is stale. Undefined
   * once the act has run.
   */
  deciding(seq: number | undefined): void;
  /** Stop for good. Safe to call twice. */
  stop(): void;
}

/** A tool call the guard is asked to run, like any other. */
export interface LiveCall {
  name: string;
  input: Record<string, unknown>;
}

export interface LiveScreens {
  /**
   * The call that asks the owner for a session where the chat has none, run
   * through the turn's guard as a model's own first step would be; undefined
   * when the chat already has one.
   */
  opening(conversation: string, task: string): LiveCall | undefined;
  /** Why this chat's screen cannot be watched now, in words for the owner; undefined when it can. */
  unwatchable(conversation: string): string | undefined;
  /** The tools a live session on this chat's screen acts with, by name. */
  tools(conversation: string): string[];
  /** What a live session is told about this screen and how to act on it. */
  brief(conversation: string): string;
  watch(conversation: string, options: LiveScreenOptions, on: (event: LiveScreenEvent) => void): Promise<LiveWatch>;
}

/** What the owner allows a watched screen to send (docs/configuration.md, Live sessions). */
export interface LiveScreenOptions {
  /** Pictures: none (words alone), one where the words say too little of the screen, or the part that changed each time. */
  pictures: "never" | "thin" | "changed";
  /** The most words one event may carry, a whole screen included: one that would say more is cut, and says so. */
  maxChars: number;
}
