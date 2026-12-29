/**
 * Every message the owner sends has an id, made by the surface it is sent
 * from and sent with it. KOS keeps it with the words wherever they stand (its
 * queue, a turn's start, the chat) and answers a second send of one it has
 * with how that one stands, running nothing: a surface whose line was cut may
 * ask, and send again, without the words running twice.
 */

/** What KOS did with a message it has: it waits its turn, runs, was taken in by a turn already running, was answered, failed, was dropped by the owner while it waited, or was not run (it waited too long, KOS was halted, a Stop came first) and runs only when the owner sends it again themselves. */
export type MessageStanding = "waiting" | "running" | "heard" | "answered" | "failed" | "dropped" | "notrun";

export interface HadMessage {
  standing: MessageStanding;
  /** The chat it went to. */
  chat?: string;
  /** Why it failed or was not run, in KOS's words. */
  why?: string;
  /** KOS has the id, but for other words, files or another chat: these are not had, and did not run. */
  other?: true;
}

/** Said of words sent with the id of others. */
export const OTHER_WORDS = "KOS has other words by this message's id, so these did not run. Send them again.";

const FORM = /^[A-Za-z0-9_-]{8,80}$/;

/** A message's id as a surface sent it; undefined where it is none. */
export const messageIdOf = (given: unknown): string | undefined => (typeof given === "string" && FORM.test(given) ? given : undefined);

/** On every answer of KOS's own, and on none of a proxy's or a tunnel's in front of it. */
export const KOS_HEADER = "x-kos";

/** An id for a message about to be sent; a page read over a plain line has no `randomUUID`. */
export const newMessageId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** Who a message sent from the dashboard is kept under. */
export const DASHBOARD_SENDER = "dashboard";

/** An id as KOS keeps it: under who sent it, so no surface, device or guest can claim another's. */
export const messageKey = (sender: string, id: string): string => `${sender}:${id}`;

/** The sender's own id out of a kept one; undefined for another's. */
export const ownMessageId = (sender: string, mid: string | undefined): string | undefined => (mid?.startsWith(`${sender}:`) ? mid.slice(sender.length + 1) : undefined);
