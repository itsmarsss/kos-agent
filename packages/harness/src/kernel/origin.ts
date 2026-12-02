import type { Guest } from "../channels/types.js";
import type { MessageFrom, MessageOrigin, MessageRoom } from "../models/types.js";
import type { GuestOrigin } from "./caller.js";

/**
 * Where a turn's message came from, as the transcript will say it.
 *
 * The owner typing on the dashboard is the ordinary case and gets no
 * origin at all, so a label only ever marks the exception: a surface, a
 * room on it, a guest, a schedule, the chat that dispatched it.
 */
export function originOf(opts: { channel?: string; via?: string; room?: MessageRoom; guest?: Guest; from?: MessageFrom; guested?: GuestOrigin }): MessageOrigin | undefined {
  const via = opts.via ?? opts.channel;
  const from: MessageFrom | undefined = opts.guest ? { kind: "guest", name: opts.guest.name, id: opts.guest.id } : opts.from;
  if ((!via || via === "dashboard") && !from && !opts.room && !opts.guested) return undefined;
  return {
    via: via ?? "dashboard",
    ...(opts.room ? { room: opts.room } : {}),
    ...(from ? { from } : {}),
    ...(opts.guested ? { guested: opts.guested } : {}),
  };
}

/** The name the owner's words in a guest-visible place go under in its room: a copy of a turn said in its own chat. */
export const OWNER_IN_ROOM = "[the owner, in the channel] ";

/** What an action schedule's run is in its chat, before the calls it made. */
export const SCHEDULE_FIRED = "The schedule fired.";

/** How the turn that carries out a suggestion the owner said yes to opens. */
export const GO_AHEAD = "You suggested this yourself, and the owner has said to go ahead.";

/** How the page's words the owner quoted open, in the block of their own they ride in beside the owner's. */
export const QUOTE_HEAD = "[The owner quoted this from ";
